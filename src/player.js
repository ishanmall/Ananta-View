import * as THREE from 'three';
import { clamp, lerp, smoothstep, Noise2D } from './audio.js';

export const WALK_SPEED = 6.5, JOG_SPEED = 14.0, WALK_STEP_LENGTH = 2.1, JOG_STEP_LENGTH = 3.2, JUMP_SPEED = 5.5;
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const smooth = (v) => { const t = clamp01(v); return t * t * (3 - 2 * t); };
export const gaitBlend = (speed) => smooth((speed - WALK_SPEED) / (JOG_SPEED - WALK_SPEED));
export const stepLengthAt = (speed) => WALK_STEP_LENGTH + (JOG_STEP_LENGTH - WALK_STEP_LENGTH) * gaitBlend(speed);
export const gaitCycleRate = (speed) => Math.min(1.85, speed / Math.max(0.01, stepLengthAt(speed) * 2));
export const stepRate = (speed) => Math.min(3.7, speed / Math.max(0.01, stepLengthAt(speed)));

export const BODY_WORLD_LAYER = 2, BODY_FIRST_PERSON_LAYER = 3;
export const BODY_ATLAS = Object.freeze({ columns: 4, rows: 2, skin: 0, shirt: 1, trousers: 2, leather: 3, hair: 4, rubber: 5 });
export const BODY_SURFACE = `float bodyUnit(float v){return v*0.5+0.5;}
void skinSurface(vec2 p,out vec3 albedo,out float height,out float rough,out float ao){float tone=bodyUnit(pfbm(p*vec2(4.,5.),vec2(4.,5.),4)),warm=bodyUnit(pfbm(p*vec2(9.,7.)+2.7,vec2(9.,7.),3)),pores=bodyUnit(pnoise(p*vec2(72.,80.),vec2(72.,80.)));vec2 fw=pworley(p*vec2(18.,20.)+5.,vec2(18.,20.));float freckle=sstep(0.105,0.018,fw.x)*sstep(0.47,0.78,bodyUnit(pnoise(p*vec2(7.,8.)+11.,vec2(7.,8.))));albedo=mix(vec3(0.435,0.245,0.178),vec3(0.655,0.405,0.292),0.28+tone*0.58)*vec3(0.94+warm*0.10,0.92+warm*0.06,0.94-warm*0.03);albedo=mix(albedo,vec3(0.225,0.105,0.066),freckle*0.46);height=0.50+(pores-0.5)*0.055+freckle*0.018;rough=0.48+(1.-tone)*0.16+pores*0.05;ao=1.;}
void shirtSurface(vec2 p,out vec3 albedo,out float height,out float rough,out float ao){float broad=bodyUnit(pfbm(p*vec2(3.,4.),vec2(3.,4.),4)),warp=1.-abs(pnoise(p*vec2(58.,5.),vec2(58.,5.))),weft=1.-abs(pnoise(p*vec2(5.,64.)+17.,vec2(5.,64.))),thread=max(pow(warp,8.),pow(weft,8.)),crease=bodyUnit(pnoise(p*vec2(7.,3.)+31.,vec2(7.,3.)));albedo=mix(vec3(0.075,0.105,0.052),vec3(0.175,0.215,0.108),0.20+broad*0.62)*(0.91+thread*0.13+(crease-0.5)*0.08);height=0.48+thread*0.17+(crease-0.5)*0.05;rough=0.82+broad*0.10-thread*0.04;ao=0.95+broad*0.05;}
void trouserSurface(vec2 p,out vec3 albedo,out float height,out float rough,out float ao){float broad=bodyUnit(pfbm(p*vec2(4.,5.)+7.,vec2(4.,5.),4)),fine=bodyUnit(pnoise(p*vec2(54.,58.),vec2(54.,58.)));vec2 q=abs(fract(p*vec2(18.,20.))-0.5);float ripstop=sstep(0.49,0.445,max(q.x,q.y)),soil=sstep(0.54,0.82,bodyUnit(pfbm(p*vec2(6.,7.)+43.,vec2(6.,7.),3)));albedo=mix(mix(vec3(0.128,0.102,0.061),vec3(0.275,0.226,0.132),broad),vec3(0.080,0.064,0.036),soil*0.32)*(0.94+fine*0.10+ripstop*0.08);height=0.48+(fine-0.5)*0.07+ripstop*0.13;rough=0.78+broad*0.12+soil*0.07;ao=0.94+broad*0.06;}
void leatherSurface(vec2 p,out vec3 albedo,out float height,out float rough,out float ao){float grain=bodyUnit(pfbm(p*vec2(18.,9.),vec2(18.,9.),4)),fold=abs(pnoise(p*vec2(4.,12.)+9.,vec2(4.,12.))),scuff=sstep(0.63,0.89,bodyUnit(pfbm(p*vec2(9.,11.)+25.,vec2(9.,11.),3)));albedo=mix(mix(vec3(0.030,0.016,0.009),vec3(0.120,0.061,0.027),0.28+grain*0.54),vec3(0.205,0.130,0.073),scuff*0.36);height=0.46+(grain-0.5)*0.17-fold*0.07+scuff*0.035;rough=0.54+grain*0.24+scuff*0.17;ao=0.93+grain*0.07;}
void hairSurface(vec2 p,out vec3 albedo,out float height,out float rough,out float ao){float mass=bodyUnit(pfbm(p*vec2(4.,3.),vec2(4.,3.),3)),strand=1.-abs(pnoise(p*vec2(74.,5.)+3.,vec2(74.,5.))),shine=pow(strand,6.);albedo=mix(vec3(0.012,0.006,0.004),vec3(0.090,0.040,0.018),0.18+mass*0.56+shine*0.18);height=0.46+strand*0.15+(mass-0.5)*0.05;rough=0.56+(1.-mass)*0.18-shine*0.08;ao=0.93+mass*0.07;}
void rubberSurface(vec2 p,out vec3 albedo,out float height,out float rough,out float ao){float grain=bodyUnit(pnoise(p*vec2(48.,52.),vec2(48.,52.))),worn=bodyUnit(pfbm(p*vec2(5.,6.)+19.,vec2(5.,6.),3));albedo=mix(vec3(0.007,0.008,0.007),vec3(0.032,0.029,0.022),0.20+worn*0.58);height=0.47+(grain-0.5)*0.09;rough=0.88+worn*0.10;ao=0.94+worn*0.06;}
void surf(vec2 uv,out vec3 albedo,out float height,out float rough,out float ao){vec2 g=vec2(4.,2.),cell=floor(uv*g),p=fract(uv*g);int id=int(cell.x+cell.y*4.+0.5);if(id==0)skinSurface(p,albedo,height,rough,ao);else if(id==1)shirtSurface(p,albedo,height,rough,ao);else if(id==2)trouserSurface(p,albedo,height,rough,ao);else if(id==3)leatherSurface(p,albedo,height,rough,ao);else if(id==4)hairSurface(p,albedo,height,rough,ao);else rubberSurface(p,albedo,height,rough,ao);}`;

const bakeSurface = () => {
  const mk = () => { const t = new THREE.DataTexture(new Uint8Array([180, 180, 180, 255]), 1, 1); t.needsUpdate = true; return t; };
  const map = mk(), normalMap = mk(), ormMap = mk();
  return { map, normalMap, ormMap, dispose() { map.dispose(); normalMap.dispose(); ormMap.dispose(); } };
};

const TAU = Math.PI * 2, DOWN = new THREE.Vector3(0, -1, 0), X_AXIS = new THREE.Vector3(1, 0, 0), ONE3 = new THREE.Vector3(1, 1, 1);
const PAD = 0.035, FP_LEG_TILT = 0.30, FP_KNEE_Z = -0.12, UPPER_LEG = 0.50, LOWER_LEG = 0.50;
const EPS = 1e-9, MOVE_EPSILON = 1e-4, DEFAULT_SKIN = 0.018, DEFAULT_STEP_HEIGHT = 0.48, MAX_SLIDES = 4, MAX_DEPENETRATIONS = 4;
const CIRCLE = 0, CAPSULE = 1, BOX = 2;
const EYE = 1.66, GROUND_ACCEL = 14.0, GROUND_BRAKE = 14.0, AIR_STEER = 2.5, AIR_DRAG = 0.18, STRAFE_SCALE = 0.90, BACKWARD_SCALE = 0.85;
const PLAYER_RADIUS = 0.32, PLAYER_HEADROOM = 0.14, MAX_SLOPE = 0.72, TAKEOFF_TIME = 0.14, LAND_TIME = 0.18, GRAVITY = 12.0;
const LOOK_SMOOTH = 24.0, CAM_POS_SMOOTH = 28.0, MAX_MOUSE_DELTA = 120;

const fract = (v) => v - Math.floor(v);
const response = (rate, dt) => 1 - Math.exp(-rate * dt);
const finiteOr = (v, fb) => (Number.isFinite(v) ? v : fb);
const matrixAt = (pos, scale = null, euler = null) => new THREE.Matrix4().compose(pos, euler ? new THREE.Quaternion().setFromEuler(euler) : new THREE.Quaternion(), scale || ONE3);

class MeshBatch {
  constructor(cell) { this.cell = cell; this.pos = []; this.nor = []; this.uv = []; this.skin = []; this.weight = []; this.idx = []; }
  add(source, transform, boneIndex) {
    if (!source.attributes.normal) source.computeVertexNormals();
    const p = source.attributes.position, n = source.attributes.normal, uv = source.attributes.uv;
    const nm = new THREE.Matrix3().getNormalMatrix(transform), P = new THREE.Vector3(), N = new THREE.Vector3();
    const base = this.pos.length / 3, col = this.cell % BODY_ATLAS.columns, row = Math.floor(this.cell / BODY_ATLAS.columns), span = 1 - PAD * 2;
    for (let i = 0; i < p.count; i++) {
      P.fromBufferAttribute(p, i).applyMatrix4(transform); N.fromBufferAttribute(n, i).applyMatrix3(nm).normalize();
      this.pos.push(P.x, P.y, P.z); this.nor.push(N.x, N.y, N.z);
      this.uv.push((col + PAD + (uv ? uv.getX(i) : 0.5) * span) / BODY_ATLAS.columns, (row + PAD + (uv ? uv.getY(i) : 0.5) * span) / BODY_ATLAS.rows);
      this.skin.push(boneIndex, 0, 0, 0); this.weight.push(1, 0, 0, 0);
    }
    if (source.index) for (let i = 0; i < source.index.count; i++) this.idx.push(base + source.index.getX(i));
    else for (let i = 0; i < p.count; i++) this.idx.push(base + i);
    source.dispose();
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2)); g.setAttribute('uv2', new THREE.Float32BufferAttribute(this.uv.slice(), 2));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(this.skin, 4)); g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(this.weight, 4));
    g.setIndex(this.idx); g.computeBoundingBox(); g.computeBoundingSphere(); return g;
  }
  get triangles() { return this.idx.length / 3; }
}

function segmentGeometry(length, topX, topZ, bottomX, bottomZ, radial, rings = 5) {
  const pos = [], uv = [], idx = [], row = radial + 1;
  for (let i = 0; i <= rings; i++) {
    const t = i / rings, rd = 0.76 + 0.24 * Math.pow(Math.sin(Math.PI * t), 0.55), rx = lerp(topX, bottomX, t) * rd, rz = lerp(topZ, bottomZ, t) * rd;
    for (let j = 0; j <= radial; j++) { const u = j / radial, a = u * TAU; pos.push(Math.cos(a) * rx, -t * length, Math.sin(a) * rz); uv.push(u, 1 - t); }
  }
  for (let i = 0; i < rings; i++) for (let j = 0; j < radial; j++) { const a = i * row + j, b = a + 1, c = a + row; idx.push(a, b, c, b, c + 1, c); }
  const top = pos.length / 3; pos.push(0, 0, 0); uv.push(0.5, 1);
  const bottom = pos.length / 3; pos.push(0, -length, 0); uv.push(0.5, 0);
  const last = rings * row;
  for (let j = 0; j < radial; j++) idx.push(top, j + 1, j, bottom, last + j, last + j + 1);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals(); return g;
}

function loftGeometry(profile, radial) {
  const pos = [], uv = [], idx = [], row = radial + 1;
  for (let i = 0; i < profile.length; i++) {
    const r = profile[i];
    for (let j = 0; j <= radial; j++) { const u = j / radial, a = u * TAU; pos.push((r.x || 0) + Math.cos(a) * r.rx, r.y, (r.z || 0) + Math.sin(a) * r.rz); uv.push(u, 1 - i / (profile.length - 1)); }
  }
  for (let i = 0; i < profile.length - 1; i++) for (let j = 0; j < radial; j++) { const a = i * row + j, b = a + 1, c = a + row; idx.push(a, b, c, b, c + 1, c); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals(); return g;
}

const addShape = (batch, geom, bone, pos, scale = null, rot = null) => batch.add(geom, matrixAt(pos, scale, rot), bone);
const addSegment = (batch, bone, pos, len, r, d, rot = null) => addShape(batch, segmentGeometry(len, r[0], r[1], r[2], r[3], d.radial, d.rings), bone, pos, null, rot);
const addEllipsoid = (batch, bone, pos, r, d, seg = null) => addShape(batch, new THREE.SphereGeometry(1, seg || d.sphere, Math.max(5, Math.floor((seg || d.sphere) * 0.66))), bone, pos, new THREE.Vector3(r[0], r[1], r[2]));
const addBox = (batch, bone, pos, s, rot = null) => addShape(batch, new THREE.BoxGeometry(s[0], s[1], s[2], 1, 1, 1), bone, pos, null, rot);

export class PlayerBody {
  constructor(renderer, walker, { tier = 'high' } = {}) {
    this.walker = walker; this.root = new THREE.Group(); this.root.name = 'playerBody'; this.root.frustumCulled = false;
    this.meshes = []; this.materials = []; this._visibleTriangles = 0; this._hiddenTriangles = 0;
    this._moveDir = new THREE.Vector2(0, -1); this._prev = new THREE.Vector3(walker.pos.x, 0, walker.pos.z);
    this._tmp = { d: new THREE.Vector3(), pole: new THREE.Vector3(), perp: new THREE.Vector3(), knee: new THREE.Vector3(), a: new THREE.Vector3(), b: new THREE.Vector3(), c: new THREE.Vector3(), e: new THREE.Vector3(), tL: new THREE.Vector3(), tR: new THREE.Vector3(), fp: new THREE.Vector3(), air: new THREE.Vector3(), brace: new THREE.Vector3(), q0: new THREE.Quaternion(), q1: new THREE.Quaternion(), q2: new THREE.Quaternion(), q3: new THREE.Quaternion() };
    this._feet = { L: { planted: false, anchor: new THREE.Vector3(), local: new THREE.Vector3() }, R: { planted: false, anchor: new THREE.Vector3(), local: new THREE.Vector3() } };
    this._solved = [{ tag: 'L', target: null, toe: 0, planted: false }, { tag: 'R', target: null, toe: 0, planted: false }];
    this._lastJumpState = walker.jumpState; this._reachDrop = 0;
    this.eyeHeight = walker.pos.y - walker.terrain.height(walker.pos.x, walker.pos.z);
    this.detail = tier === 'low' ? { radial: 7, rings: 4, sphere: 9 } : tier === 'medium' ? { radial: 8, rings: 5, sphere: 10 } : { radial: 10, rings: 6, sphere: 12 };
    this._buildSkeleton(); this._buildMaterials(renderer, tier); this._buildGeometry(); this.setQuality(tier);
    this._placeRoot(); this._poseArms(0, 0); this._poseLegs(0, this._moveDir, 0); this._poseFirstPersonLegs(0, this._moveDir, 0);
  }

  _addBone(name, parent, x, y, z) {
    const b = new THREE.Bone(); b.name = name; b.position.set(x, y, z); parent.add(b);
    this.bone[name] = b; this.boneIndex[name] = this.bones.length; this.bones.push(b); return b;
  }

  _buildSkeleton() {
    this.bones = []; this.bone = Object.create(null); this.boneIndex = Object.create(null);
    const rig = new THREE.Bone(); rig.name = 'bodyRoot'; this.root.add(rig);
    this.bone.bodyRoot = rig; this.boneIndex.bodyRoot = 0; this.bones.push(rig);
    const hips = this._addBone('hips', rig, 0, 0.92, 0), spine = this._addBone('spine', hips, 0, 0.20, 0), chest = this._addBone('chest', spine, 0, 0.23, -0.005), neck = this._addBone('neck', chest, 0, 0.19, 0);
    this._addBone('head', neck, 0, 0.11, -0.005);
    for (const side of [-1, 1]) {
      const tag = side < 0 ? 'L' : 'R', ua = this._addBone(`upperArm${tag}`, chest, side * 0.19, 0.075, -0.018), fa = this._addBone(`foreArm${tag}`, ua, 0, -0.27, 0);
      this._addBone(`hand${tag}`, fa, 0, -0.27, 0);
      const th = this._addBone(`thigh${tag}`, hips, side * 0.105, -0.01, -0.09), sh = this._addBone(`shin${tag}`, th, 0, -UPPER_LEG, 0);
      this._addBone(`foot${tag}`, sh, 0, -LOWER_LEG, 0);
      const fpS = this._addBone(`fpShin${tag}`, rig, side * 0.105, 0.47, FP_KNEE_Z);
      this._addBone(`fpFoot${tag}`, fpS, 0, -Math.cos(FP_LEG_TILT) * 0.44, -Math.sin(FP_LEG_TILT) * 0.44);
    }
    this.root.updateMatrixWorld(true); this.skeleton = new THREE.Skeleton(this.bones);
  }

  _buildMaterials(renderer, tier) {
    this.atlas = bakeSurface(renderer, BODY_SURFACE, { size: tier === 'low' ? 256 : 512, normalStrength: 2.2 });
    for (const t of [this.atlas.map, this.atlas.normalMap, this.atlas.ormMap]) { t.wrapS = THREE.ClampToEdgeWrapping; t.wrapT = THREE.ClampToEdgeWrapping; }
    const make = (name, ns, ao = 0.35) => {
      const m = new THREE.MeshStandardMaterial({ map: this.atlas.map, normalMap: this.atlas.normalMap, roughnessMap: this.atlas.ormMap, aoMap: this.atlas.ormMap, aoMapIntensity: ao, roughness: 1, metalness: 0, normalScale: new THREE.Vector2(ns, ns) });
      m.name = `body-${name}`; m.dithering = true; m.userData.baseNormalScale = ns; this.materials.push(m); return m;
    };
    this.mat = { skin: make('skin', 0.42, 0.18), shirt: make('shirt', 0.80, 0.32), trousers: make('trousers', 0.82, 0.34), leather: make('leather', 0.92, 0.30), hair: make('hair', 0.72, 0.28), rubber: make('rubber', 0.58, 0.24) };
  }

  _bonePosition(name) { return new THREE.Vector3().setFromMatrixPosition(this.bone[name].matrixWorld); }

  _buildGeometry() {
    const d = this.detail, bi = this.boneIndex;
    const V = { skin: new MeshBatch(BODY_ATLAS.skin), shirt: new MeshBatch(BODY_ATLAS.shirt), trousers: new MeshBatch(BODY_ATLAS.trousers), leather: new MeshBatch(BODY_ATLAS.leather), rubber: new MeshBatch(BODY_ATLAS.rubber) };
    const H = { skin: new MeshBatch(BODY_ATLAS.skin), shirt: new MeshBatch(BODY_ATLAS.shirt), trousers: new MeshBatch(BODY_ATLAS.trousers), leather: new MeshBatch(BODY_ATLAS.leather), hair: new MeshBatch(BODY_ATLAS.hair), rubber: new MeshBatch(BODY_ATLAS.rubber) };
    H.shirt.add(loftGeometry([{ y: 1.50, rx: 0.180, rz: 0.095, z: 0.002 }, { y: 1.43, rx: 0.205, rz: 0.110, z: -0.004 }, { y: 1.33, rx: 0.180, rz: 0.112, z: -0.010 }, { y: 1.22, rx: 0.154, rz: 0.096, z: -0.003 }, { y: 1.12, rx: 0.137, rz: 0.086, z: 0.004 }], d.radial + 2), new THREE.Matrix4(), bi.chest);
    addEllipsoid(H.shirt, bi.chest, new THREE.Vector3(0, 1.31, 0.125), [0.145, 0.215, 0.085], d); addBox(H.shirt, bi.chest, new THREE.Vector3(0, 1.20, 0.178), [0.19, 0.035, 0.045]);
    addEllipsoid(H.skin, bi.head, new THREE.Vector3(0, 1.665, -0.012), [0.088, 0.112, 0.092], d); addSegment(H.skin, bi.neck, new THREE.Vector3(0, 1.59, 0), 0.11, [0.050, 0.047, 0.044, 0.042], d); addEllipsoid(H.skin, bi.head, new THREE.Vector3(0, 1.655, -0.096), [0.022, 0.031, 0.038], d, 8);
    for (const side of [-1, 1]) addEllipsoid(H.skin, bi.head, new THREE.Vector3(side * 0.088, 1.665, -0.005), [0.014, 0.026, 0.010], d, 7);
    addEllipsoid(H.hair, bi.head, new THREE.Vector3(0, 1.702, 0.018), [0.092, 0.095, 0.091], d); addEllipsoid(H.hair, bi.head, new THREE.Vector3(0, 1.690, 0.103), [0.060, 0.058, 0.050], d, 9);
    addSegment(H.hair, bi.head, new THREE.Vector3(0, 1.665, 0.118), 0.205, [0.038, 0.034, 0.020, 0.018], d, new THREE.Euler(-0.10, 0, 0.08));
    H.trousers.add(loftGeometry([{ y: 1.13, rx: 0.139, rz: 0.086 }, { y: 1.06, rx: 0.166, rz: 0.102 }, { y: 0.96, rx: 0.178, rz: 0.108 }, { y: 0.87, rx: 0.145, rz: 0.091 }], d.radial + 2), new THREE.Matrix4(), bi.hips);
    H.leather.add(loftGeometry([{ y: 1.115, rx: 0.148, rz: 0.094 }, { y: 1.075, rx: 0.156, rz: 0.100 }], d.radial + 2), new THREE.Matrix4(), bi.hips);
    addBox(H.leather, bi.hips, new THREE.Vector3(0, 1.095, -0.102), [0.050, 0.040, 0.014]);
    const fingerX = [-0.028, -0.010, 0.010, 0.028], fingerL = [0.066, 0.075, 0.072, 0.058];
    for (const side of [-1, 1]) {
      const tag = side < 0 ? 'L' : 'R', sh = this._bonePosition(`upperArm${tag}`), el = this._bonePosition(`foreArm${tag}`), wr = this._bonePosition(`hand${tag}`);
      const hip = this._bonePosition(`thigh${tag}`), kn = this._bonePosition(`shin${tag}`), an = this._bonePosition(`foot${tag}`), fpK = this._bonePosition(`fpShin${tag}`), fpA = this._bonePosition(`fpFoot${tag}`);
      for (const batch of [V.shirt, H.shirt]) { addSegment(batch, bi[`upperArm${tag}`], sh, 0.255, [0.064, 0.058, 0.053, 0.048], d); addSegment(batch, bi[`upperArm${tag}`], sh.clone().add(new THREE.Vector3(0, -0.230, 0)), 0.050, [0.060, 0.054, 0.057, 0.051], d); }
      for (const batch of [V.skin, H.skin]) {
        addSegment(batch, bi[`foreArm${tag}`], el, 0.265, [0.050, 0.045, 0.035, 0.031], d); addEllipsoid(batch, bi[`hand${tag}`], wr.clone().add(new THREE.Vector3(0, -0.066, -0.002)), [0.047, 0.077, 0.031], d, 9);
        for (let f = 0; f < 4; f++) { const st = wr.clone().add(new THREE.Vector3(fingerX[f], -0.116, -0.004)); addShape(batch, segmentGeometry(fingerL[f], 0.011, 0.010, 0.008, 0.008, 6, 3), bi[`hand${tag}`], st, null, new THREE.Euler(0.04 + f * 0.012, 0, (f - 1.5) * 0.035)); addEllipsoid(batch, bi[`hand${tag}`], st.clone().add(new THREE.Vector3(0, -fingerL[f], -0.002)), [0.0085, 0.010, 0.008], d, 6); }
        addShape(batch, segmentGeometry(0.060, 0.014, 0.012, 0.010, 0.009, 7, 3), bi[`hand${tag}`], wr.clone().add(new THREE.Vector3(side * 0.040, -0.068, -0.003)), null, new THREE.Euler(0.18, 0, -side * 0.70));
      }
      addSegment(H.trousers, bi[`thigh${tag}`], hip, 0.490, [0.092, 0.086, 0.070, 0.066], d);
      addSegment(V.trousers, bi.hips, new THREE.Vector3(side * 0.105, 0.91, 0), 0.475, [0.050, 0.045, 0.060, 0.050], d, new THREE.Euler(0.255, 0, -side * 0.025));
      addBox(H.trousers, bi[`thigh${tag}`], hip.clone().add(new THREE.Vector3(side * 0.083, -0.205, 0.006)), [0.028, 0.125, 0.105], new THREE.Euler(0, 0, side * 0.03));
      const addLowerLeg = (tr, le, ru, K, A, sB, fB, tilt, len) => {
        const eTilt = new THREE.Euler(tilt, 0, 0);
        addSegment(tr, bi[sB], K, len - 0.11, [0.073, 0.068, 0.058, 0.053], d, eTilt); addBox(tr, bi[sB], K.clone().add(new THREE.Vector3(0, -0.045, -0.067).applyEuler(eTilt)), [0.102, 0.100, 0.018], eTilt);
        addSegment(le, bi[sB], K.clone().add(new THREE.Vector3(0, -(len - 0.155), 0).applyEuler(eTilt)), 0.185, [0.064, 0.059, 0.069, 0.064], d, eTilt);
        addEllipsoid(le, bi[fB], A.clone().add(new THREE.Vector3(0, 0.012, -0.105)), [0.078, 0.058, 0.150], d, 10); addBox(ru, bi[fB], A.clone().add(new THREE.Vector3(0, -0.018, -0.105)), [0.164, 0.036, 0.302]);
        for (let l = 0; l < 4; l++) addBox(ru, bi[fB], A.clone().add(new THREE.Vector3(0, 0.062, -0.060 - l * 0.030)), [0.105 - l * 0.010, 0.009, 0.010], new THREE.Euler(0, 0, (l % 2 ? 1 : -1) * 0.055));
        for (let t = 0; t < 4; t++) addBox(ru, bi[fB], A.clone().add(new THREE.Vector3(0, -0.039, -0.205 + t * 0.067)), [0.145, 0.018, 0.030]);
      };
      addLowerLeg(V.trousers, V.leather, V.rubber, fpK, fpA, `fpShin${tag}`, `fpFoot${tag}`, FP_LEG_TILT, 0.44);
      addLowerLeg(H.trousers, H.leather, H.rubber, kn, an, `shin${tag}`, `foot${tag}`, 0, LOWER_LEG);
    }
    for (const [k, b] of Object.entries(V)) { this._makeMesh(k, b, this.mat[k], BODY_FIRST_PERSON_LAYER, false); this._visibleTriangles += b.triangles; }
    for (const [k, b] of Object.entries(H)) { this._makeMesh(`${k}World`, b, this.mat[k], BODY_WORLD_LAYER, true); this._hiddenTriangles += b.triangles; }
  }

  _makeMesh(name, batch, material, layer, worldOnly) {
    const mesh = new THREE.SkinnedMesh(batch.geometry(), material);
    mesh.name = `body-${name}`; mesh.castShadow = worldOnly; mesh.receiveShadow = true; mesh.frustumCulled = false; mesh.layers.set(layer); mesh.userData.worldOnly = worldOnly;
    if (worldOnly) mesh.onAfterShadow = () => mesh.layers.set(BODY_WORLD_LAYER);
    this.root.add(mesh); this.root.updateMatrixWorld(true); mesh.bind(this.skeleton); mesh.normalizeSkinWeights(); this.meshes.push(mesh);
  }

  _placeRoot() {
    const w = this.walker, back = 0.055;
    this.root.position.set(w.pos.x + Math.sin(w.yaw) * back, w.pos.y - this.eyeHeight - w.jumpCrouch * 0.105, w.pos.z + Math.cos(w.yaw) * back);
    this.root.rotation.set(0, w.yaw, 0); this.root.updateMatrixWorld(true);
  }

  _sampleMoveDirection(dt) {
    const w = this.walker, dx = w.pos.x - this._prev.x, dz = w.pos.z - this._prev.z, travel = Math.hypot(dx, dz), lim = Math.max(1.5, dt * 24);
    this._prev.set(w.pos.x, 0, w.pos.z);
    if (dt > 0 && travel > 1e-5 && travel < lim) {
      const c = Math.cos(w.yaw), s = Math.sin(w.yaw), lx = c * dx - s * dz, lz = s * dx + c * dz, inv = 1 / Math.hypot(lx, lz), k = Math.min(1, dt * 12);
      this._moveDir.set(lerp(this._moveDir.x, lx * inv, k), lerp(this._moveDir.y, lz * inv, k)).normalize();
    } else if (travel >= lim) { this._feet.L.planted = false; this._feet.R.planted = false; }
    return this._moveDir;
  }

  _poseArms(move, run) {
    const w = this.walker, phase = w.bobPhase * TAU, lookDown = smooth((-w.pitch - 0.42) / 0.58);
    const baseReach = lerp(0.08, lerp(0.30, 0.44, run), move), swing = Math.sin(phase) * lerp(0.22, 0.36, run) * move, cross = Math.cos(phase) * lerp(0.018, 0.036, run) * move;
    const air = w.jumpAir, takeoff = w.jumpTakeoff, land = w.jumpLand;
    for (const side of [-1, 1]) {
      const tag = side < 0 ? 'L' : 'R', upper = this.bone[`upperArm${tag}`], fore = this.bone[`foreArm${tag}`], hand = this.bone[`hand${tag}`];
      let reach = baseReach - side * swing, elbow = lerp(0.08, lerp(0.18, 0.40, run), move) + Math.max(0, -side * swing) * 0.32, spread = side * (0.105 + cross);
      reach = lerp(reach, -0.08, takeoff); elbow = lerp(elbow, 0.34, takeoff);
      reach = lerp(reach, 0.36, air); elbow = lerp(elbow, 0.72, air); spread = lerp(spread, side * 0.32, air);
      reach = lerp(reach, 0.40, land); elbow = lerp(elbow, 0.58, land);
      const ld = lookDown * (1 - air * 0.8);
      upper.rotation.order = 'YXZ'; upper.rotation.set(clamp(lerp(reach, 0.06, ld), -0.16, 0.92), cross * side, spread + side * lerp(0, 0.04, lookDown));
      fore.rotation.order = 'YXZ'; fore.rotation.set(clamp(lerp(elbow, 0.05, ld), 0.04, 1.05), 0, -side * 0.035);
      hand.rotation.set(lerp(-0.08, -0.22, air), side * lerp(0.34, 0.68, air), -side * 0.055);
    }
  }

  _footTarget(side, phase, stepLength, move, dir, run, outVec) {
    const stance = lerp(0.54, 0.48, run), travel = Math.min(0.85, stepLength * 0.42) * 2 * stance * move;
    let along = 0, lift = 0, toe = 0;
    if (phase < stance) { const u = phase / stance; along = travel * (0.5 - u); toe = -0.05 * smooth((u - 0.72) / 0.28) * move; }
    else { const u = smooth((phase - stance) / (1 - stance)), s = Math.sin(u * Math.PI); along = lerp(-travel * 0.5, travel * 0.5, u); lift = s * lerp(0.04, lerp(0.09, 0.13, run), move); toe = s * lerp(0.12, 0.18, run) * move; }
    outVec.set(side * 0.105 + dir.x * along, 0.055 + lift, lerp(-0.10, -0.04, move) + dir.y * along);
    return { point: outVec, toe, inStance: phase < stance };
  }

  _plantTarget(tag, localPoint) { const st = this._feet[tag]; st.anchor.copy(localPoint); this.root.localToWorld(st.anchor); st.anchor.y = this.walker.terrain.height(st.anchor.x, st.anchor.z) + 0.055; st.planted = true; }
  _lockedTarget(tag, point, inStance) { const st = this._feet[tag]; if (!inStance) { st.planted = false; return point; } if (!st.planted) this._plantTarget(tag, point); st.local.copy(st.anchor); return this.root.worldToLocal(st.local); }

  _solveLeg(tag, target, toePitch) {
    const upper = this.bone[`thigh${tag}`], lower = this.bone[`shin${tag}`], foot = this.bone[`foot${tag}`], t = this._tmp, hips = this.bone.hips;
    const H = t.a.copy(upper.position), F = t.b.copy(target).sub(hips.position);
    t.q3.copy(hips.quaternion).invert(); F.applyQuaternion(t.q3);
    const D = t.d.copy(F).sub(H); let dist = D.length(); if (dist < 1e-5) return;
    D.multiplyScalar(1 / dist); dist = clamp(dist, Math.abs(UPPER_LEG - LOWER_LEG) + 1e-4, UPPER_LEG + LOWER_LEG - 0.020); F.copy(H).addScaledVector(D, dist);
    const along = (UPPER_LEG * UPPER_LEG - LOWER_LEG * LOWER_LEG + dist * dist) / (2 * dist), bend = Math.sqrt(Math.max(0, UPPER_LEG * UPPER_LEG - along * along));
    t.pole.set(0, 0, -1); t.perp.copy(t.pole).addScaledVector(D, -t.pole.dot(D)); if (t.perp.lengthSq() < 1e-5) t.perp.set(0, 1, 0);
    t.perp.normalize(); t.knee.copy(H).addScaledVector(D, along).addScaledVector(t.perp, bend);
    upper.quaternion.setFromUnitVectors(DOWN, t.c.copy(t.knee).sub(H).normalize()); t.q0.copy(upper.quaternion).invert();
    lower.quaternion.setFromUnitVectors(DOWN, t.e.copy(F).sub(t.knee).normalize().applyQuaternion(t.q0));
    t.q1.copy(hips.quaternion).multiply(upper.quaternion).multiply(lower.quaternion).invert();
    foot.quaternion.copy(t.q1).multiply(t.q2.setFromAxisAngle(X_AXIS, toePitch));
  }

  _poseLegs(move, dir, run, dt = 1 / 60) {
    const w = this.walker, t = this._tmp;
    if (this._lastJumpState !== w.jumpState && (w.jumpState === 'airborne' || w.jumpState === 'land')) { this._feet.L.planted = false; this._feet.R.planted = false; }
    this._lastJumpState = w.jumpState;
    for (let idx = 0; idx < 2; idx++) {
      const side = idx ? 1 : -1, tag = idx ? 'R' : 'L', slot = this._solved[idx]; let target, toe = 0;
      if (w.jumpState === 'airborne') {
        const st = this._feet[tag], fall = smooth((-w.verticalVelocity - 0.25) / 2.4); st.planted = false;
        t.air.set(side * 0.11, lerp(0.22, 0.075, fall), lerp(-0.12, -0.04, fall));
        st.local.copy(st.anchor); this.root.worldToLocal(st.local); target = st.local.lerp(t.air, w.jumpAir); toe = 0.14;
      } else if (w.jumpState === 'takeoff' || w.jumpState === 'land') { target = this._lockedTarget(tag, t.brace.set(side * 0.11, 0.055, -0.04), true); }
      else { const g = this._footTarget(side, fract(w.bobPhase + (side > 0 ? 0.5 : 0)), w.stepLength, move, dir, run, idx ? t.tR : t.tL); target = this._lockedTarget(tag, g.point, g.inStance); toe = g.toe; }
      slot.target = target; slot.toe = toe; slot.planted = this._feet[tag].planted;
    }
    let neededDrop = 0; const maxReach = UPPER_LEG + LOWER_LEG - 0.020;
    for (const s of this._solved) {
      if (!s.planted) continue;
      const j = t.a.copy(this.bone[`thigh${s.tag}`].position).applyQuaternion(this.bone.hips.quaternion).add(this.bone.hips.position), dx = s.target.x - j.x, dz = s.target.z - j.z;
      neededDrop = Math.max(neededDrop, j.y - s.target.y - Math.sqrt(Math.max(0.01, maxReach * maxReach - dx * dx - dz * dz)));
    }
    neededDrop = clamp(neededDrop, 0, 0.12);
    this._reachDrop = neededDrop > this._reachDrop ? neededDrop : lerp(this._reachDrop, neededDrop, Math.min(1, dt * 5));
    if (this._reachDrop > 1e-4) {
      this.root.position.y -= this._reachDrop; this.root.updateMatrixWorld(true);
      for (const s of this._solved) if (s.planted) { const st = this._feet[s.tag]; st.local.copy(st.anchor); s.target = this.root.worldToLocal(st.local); }
    }
    for (const s of this._solved) this._solveLeg(s.tag, s.target, s.toe);
  }

  _poseFirstPersonLegs(move, dir, run) {
    const w = this.walker, centre = lerp(-0.10, -0.04, move);
    for (const side of [-1, 1]) {
      const tag = side < 0 ? 'L' : 'R', phase = fract(w.bobPhase + (side > 0 ? 0.5 : 0)), target = this._footTarget(side, phase, w.stepLength, move, dir, run, this._tmp.fp).point;
      const shin = this.bone[`fpShin${tag}`], foot = this.bone[`fpFoot${tag}`], sp = Math.sin(phase * TAU);
      shin.position.set(side * 0.105 + (target.x - side * 0.105) * 0.35, 0.47 + (target.y - 0.055) * 0.32, FP_KNEE_Z + (target.z - centre) * 0.52);
      shin.rotation.set(sp * 0.075 * move, 0, side * sp * 0.018 * move);
      if (w.jumpAir > 0) { shin.position.y = lerp(shin.position.y, 0.60, w.jumpAir); shin.position.z = lerp(shin.position.z, -0.05, w.jumpAir); shin.rotation.x = lerp(shin.rotation.x, -0.20, w.jumpAir); }
      foot.quaternion.copy(shin.quaternion).invert();
    }
  }

  update(dt) {
    const w = this.walker, dir = this._sampleMoveDirection(dt), move = smooth((w.speed - 0.04) / 0.86), run = clamp(w.runBlend, 0, 1);
    this._placeRoot();
    const phase = w.bobPhase * TAU, support = w.grounded ? 1 - w.jumpCrouch * 0.7 : 0, pY = Math.sin(phase) * lerp(0.022, 0.038, run) * move * support, pR = Math.cos(phase) * lerp(0.008, 0.014, run) * move * support, lean = run * 0.05 + w.jumpTakeoff * 0.03;
    this.bone.hips.position.set(0, 0.92 + w.gaitBounce * 0.30, 0);
    this.bone.hips.rotation.order = 'YXZ'; this.bone.hips.rotation.set(0, pY, pR);
    this.bone.spine.rotation.order = 'YXZ'; this.bone.spine.rotation.set(lean, -pY * 0.72, -pR * 0.52);
    this.bone.chest.rotation.order = 'YXZ'; this.bone.chest.rotation.set(-lean * 0.28, -pY * 0.48, -pR * 0.35);
    this.bone.neck.rotation.set(0, pY * 0.16, pR * 0.20);
    this._poseArms(move, run); this._poseLegs(move, dir, run, dt); this._poseFirstPersonLegs(move, dir, run);
    const breath = Math.sin((w._time || 0) * 1.35) * (1 - move * 0.65); this.bone.chest.scale.set(1 + breath * 0.006, 1 + breath * 0.004, 1 + breath * 0.010);
  }

  setQuality(tier) { this.quality = tier; const f = tier === 'low' ? 0.62 : tier === 'medium' ? 0.80 : tier === 'ultra' ? 1.06 : 1; for (const m of this.materials) { const n = m.userData.baseNormalScale * f; m.normalScale.set(n, n); } }
  prepareShadowPass() { for (const m of this.meshes) if (m.userData.worldOnly) m.layers.set(0); }
  showWorldBodyTo(camera, show = true) { if (show) { camera.layers.enable(BODY_WORLD_LAYER); camera.layers.disable(BODY_FIRST_PERSON_LAYER); } else { camera.layers.disable(BODY_WORLD_LAYER); camera.layers.enable(BODY_FIRST_PERSON_LAYER); } }
  stats() { let fp = 0, sh = 0; for (const m of this.meshes) if (m.userData.worldOnly) sh++; else fp++; return { meshes: this.meshes.length, firstPersonDraws: fp, shadowDraws: sh, triangles: Math.round(this._visibleTriangles + this._hiddenTriangles), firstPersonTriangles: Math.round(this._visibleTriangles), shadowTriangles: Math.round(this._hiddenTriangles), textures: 3, bones: this.bones.length, quality: this.quality }; }
  dispose() { for (const m of this.meshes) m.geometry.dispose(); for (const m of this.materials) m.dispose(); this.atlas.dispose(); this.skeleton.dispose(); this.root.removeFromParent(); }
}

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
    this.radius = PLAYER_RADIUS; this.height = EYE + PLAYER_HEADROOM;
    this.pos = new THREE.Vector3(); this.vel = new THREE.Vector3();
    this._camPos = new THREE.Vector3(); this._camYaw = 0; this._camPitch = 0;
    this.yaw = 0; this.pitch = 0; this.bobPhase = 0; this.dist = 0; this.speed = 0;
    this.stepLength = WALK_STEP_LENGTH; this._paceBlend = 0; this.runBlend = 0; this.slopeGrade = 0; this.slopeFactor = 1; this.gaitBounce = 0;
    this.grounded = true; this.verticalVelocity = 0; this.jumpState = 'grounded'; this.jumpTime = 0;
    this.jumpCrouch = 0; this.jumpTakeoff = 0; this.jumpAir = 0; this.jumpLand = 0; this.jumpHeight = 0;
    this._jumpHeld = false; this._jumpQueued = false; this._baseFov = camera.fov;
    this.keys = Object.create(null); this.enabled = false; this.pointerLock = true; this.auto = null;
    this.noise = new Noise2D(4242); this._time = 0;
    this._tmp = new THREE.Vector3(); this._ahead = new THREE.Vector3(); this._normal = new THREE.Vector3(0, 1, 0); this._q = {};
    this.onStep = null; this.onLand = null; this.placeAt(0.02);
  }

  placeAt(t) {
    const p = this.trail.pointAt(t, this._tmp), tan = this.trail.tangentAt(t, this._ahead);
    this.pos.set(p.x, this.terrain.height(p.x, p.z) + EYE, p.z);
    this.yaw = Math.atan2(-tan.x, -tan.z); this.pitch = -0.05;
    this._camYaw = this.yaw; this._camPitch = this.pitch; this._camPos.copy(this.pos);
    this.vel.set(0, 0, 0);
    this.speed = 0; this._paceBlend = 0; this.runBlend = 0; this.slopeGrade = 0; this.slopeFactor = 1; this.stepLength = WALK_STEP_LENGTH;
    this.verticalVelocity = 0; this.grounded = true; this.jumpState = 'grounded'; this.jumpTime = 0;
    this.jumpCrouch = 0; this.jumpTakeoff = 0; this.jumpAir = 0; this.jumpLand = 0; this.jumpHeight = 0;
    this.camera.position.copy(this.pos); this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ'); return this;
  }

  attach(dom) {
    this.dom = dom;
    const down = (e) => { if (e.repeat) return; this.keys[e.code] = true; if (e.code === 'Space') e.preventDefault(); };
    const up = (e) => { this.keys[e.code] = false; };
    const clear = () => { for (const c of Object.keys(this.keys)) this.keys[c] = false; this._jumpHeld = false; this._jumpQueued = false; };
    const click = () => { if (!this.pointerLock || document.pointerLockElement === dom) return; const r = dom.requestPointerLock(); if (r && r.catch) r.catch(() => {}); };
    const lock = () => { this.enabled = document.pointerLockElement === dom; if (!this.enabled) clear(); };
    const move = (e) => {
      if (!this.enabled) return;
      const mx = clamp(e.movementX || 0, -MAX_MOUSE_DELTA, MAX_MOUSE_DELTA);
      const my = clamp(e.movementY || 0, -MAX_MOUSE_DELTA, MAX_MOUSE_DELTA);
      this.yaw -= mx * 0.0022;
      this.pitch = clamp(this.pitch - my * 0.0022, -1.48, 1.48);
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
    this._time += dt; this._consumeJumpInput();
    this._updateInput(dt);
    this._updateVertical(dt); this._advanceGait(dt); this._settleCamera(dt);
  }

  _updateInput(dt) {
    const k = this.keys; let fx = 0, fz = 0;
    if (k.KeyW || this.auto) fz -= 1;
    if (k.KeyS) fz += 1;
    if (k.KeyA) fx -= 1;
    if (k.KeyD) fx += 1;
    const mag = Math.hypot(fx, fz); if (mag > 0) { fx /= mag; fz /= mag; }
    const wantJog = mag > 0 && (!!(k.ShiftLeft || k.ShiftRight) || (this.auto && this.auto.pace === 'jog'));
    this._paceBlend += ((wantJog ? 1 : 0) - this._paceBlend) * response(5.5, dt);
    const pace = lerp(WALK_SPEED, JOG_SPEED, this._paceBlend), cos = Math.cos(this.yaw), sin = Math.sin(this.yaw);
    const wx = fx * cos + fz * sin, wz = -fx * sin + fz * cos, dirScale = fz < 0 ? 1 : fz > 0 ? BACKWARD_SCALE : mag > 0 ? STRAFE_SCALE : 0;
    let grade = 0, slopeFactor = 1;
    if (this.grounded && mag > 0) {
      const n = this.terrain.normal(this.pos.x, this.pos.z, this._normal);
      grade = -(n.x * wx + n.z * wz) / Math.max(0.1, n.y);
      slopeFactor = 1 - Math.min(0.22, Math.max(0, grade - 0.06) * 0.55);
    }
    this.slopeGrade += (grade - this.slopeGrade) * response(5, dt); this.slopeFactor = slopeFactor;
    const target = pace * dirScale * slopeFactor;
    if (this.grounded) { const kr = response(mag > 0 ? GROUND_ACCEL : GROUND_BRAKE, dt); this.vel.x += ((mag > 0 ? wx * target : 0) - this.vel.x) * kr; this.vel.z += ((mag > 0 ? wz * target : 0) - this.vel.z) * kr; }
    else if (mag > 0) { const kr = response(AIR_STEER, dt); this.vel.x += (wx * target - this.vel.x) * kr; this.vel.z += (wz * target - this.vel.z) * kr; }
    else { const drag = Math.exp(-AIR_DRAG * dt); this.vel.x *= drag; this.vel.z *= drag; }
    const travelled = this._move(this.vel.x * dt, this.vel.z * dt);
    this.speed = dt > 0 ? travelled / dt : Math.hypot(this.vel.x, this.vel.z); this.runBlend = gaitBlend(this.speed); this.dist += travelled;
  }

  _consumeJumpInput() {
    const down = !!this.keys.Space, pressed = (down && !this._jumpHeld) || this._jumpQueued;
    this._jumpHeld = down; this._jumpQueued = false;
    if (pressed && this.jumpState === 'grounded') { this.jumpState = 'takeoff'; this.jumpTime = 0; }
  }

  _advanceGait(dt) {
    this.stepLength = stepLengthAt(this.speed);
    if (!this.grounded || this.jumpState === 'takeoff' || smoothstep(0.05, 0.9, this.speed) < 0.01) return;
    const prev = Math.floor(this.bobPhase * 2); this.bobPhase += gaitCycleRate(this.speed) * dt;
    if (this.onStep && Math.floor(this.bobPhase * 2) !== prev) this.onStep(this.pos, this.speed);
  }

  _updateVertical(dt) {
    const groundY = this.terrain.height(this.pos.x, this.pos.z) + EYE; this.jumpTakeoff = 0; this.jumpLand = 0;
    const kAir = response(12, dt), kGround = response(16, dt);
    if (this.jumpState === 'takeoff') {
      this.grounded = true; this.jumpAir = lerp(this.jumpAir, 0, kAir); this.pos.y += (groundY - this.pos.y) * kGround; this.jumpTime += dt;
      const u = clamp(this.jumpTime / TAKEOFF_TIME, 0, 1); this.jumpCrouch = u < 0.5 ? smoothstep(0, 0.5, u) : 1 - smoothstep(0.5, 1, u); this.jumpTakeoff = smoothstep(0.45, 1, u);
      if (u >= 1) { this.jumpState = 'airborne'; this.jumpTime = 0; this.grounded = false; this.verticalVelocity = JUMP_SPEED; this.jumpCrouch = 0; }
    } else if (this.jumpState === 'airborne') {
      this.grounded = false; this.jumpAir = lerp(this.jumpAir, 1, response(9, dt)); this.verticalVelocity -= GRAVITY * dt; this.pos.y += this.verticalVelocity * dt;
      if (this.verticalVelocity < 0 && this.pos.y <= groundY) {
        const impact = -this.verticalVelocity; this.pos.y = groundY; this.verticalVelocity = 0; this.grounded = true; this.jumpState = 'land'; this.jumpTime = 0;
        if (this.onLand) this.onLand(this.pos, impact, this.speed);
      }
    } else if (this.jumpState === 'land') {
      this.grounded = true; this.jumpAir = lerp(this.jumpAir, 0, kAir); this.pos.y += (groundY - this.pos.y) * kGround; this.jumpTime += dt;
      const u = clamp(this.jumpTime / LAND_TIME, 0, 1); this.jumpLand = u < 0.3 ? smoothstep(0, 0.3, u) : 1 - smoothstep(0.3, 1, u); this.jumpCrouch = this.jumpLand * 0.65;
      if (u >= 1) { this.jumpState = 'grounded'; this.jumpTime = 0; this.jumpCrouch = 0; this.jumpLand = 0; }
    } else { this.grounded = true; this.jumpAir = lerp(this.jumpAir, 0, kAir); this.jumpCrouch = 0; this.pos.y += (groundY - this.pos.y) * kGround; }
    if (this.pos.y < groundY) { this.pos.y = groundY; if (this.verticalVelocity < 0) this.verticalVelocity = 0; }
    this.jumpHeight = Math.max(0, this.pos.y - groundY);
  }

  _move(dx, dz) {
    const x0 = this.pos.x, z0 = this.pos.z, t = this.terrain;
    const climbable = (x, z) => { const e = 0.45, nx = t.height(x - e, z) - t.height(x + e, z), ny = 2 * e, nz = t.height(x, z - e) - t.height(x, z + e); return ny / Math.hypot(nx, ny, nz) > MAX_SLOPE; };
    let mx = 0, mz = 0;
    const feetY0 = this.pos.y - EYE;
    if (!this.grounded) {
      if (t.height(x0 + dx, z0) <= feetY0 + 0.55) mx = dx; else this.vel.x = 0;
      if (t.height(x0 + mx, z0 + dz) <= feetY0 + 0.55) mz = dz; else this.vel.z = 0;
    }
    else { if (climbable(x0 + dx, z0)) mx = dx; else if (Math.abs(dx) > 1e-8) this.vel.x = 0; if (climbable(x0 + mx, z0 + dz)) mz = dz; else if (Math.abs(dz) > 1e-8) this.vel.z = 0; }
    if (this.collision) { const feetY = this.pos.y - EYE, hit = this.collision.move(this.pos.x, this.pos.z, mx, mz, feetY, feetY + this.height, this.radius, this.vel); this.pos.x = hit.x; this.pos.z = hit.z; }
    else { this.pos.x += mx; this.pos.z += mz; }
    this.pos.x = clamp(this.pos.x, -600, 600); this.pos.z = clamp(this.pos.z, -600, 600);
    return Math.hypot(this.pos.x - x0, this.pos.z - z0);
  }

  _settleCamera(dt) {
    const kLook = response(LOOK_SMOOTH, dt), kPos = response(CAM_POS_SMOOTH, dt);
    this._camYaw += (this.yaw - this._camYaw) * kLook;
    this._camPitch += (this.pitch - this._camPitch) * kLook;

    const moving = smoothstep(0.15, 1.5, this.speed), amp = lerp(0.016, 0.028, this.runBlend) * moving * (this.grounded ? 1 - this.jumpCrouch * 0.75 : 0);
    const b = this.bobPhase * TAU, bobY = -Math.cos(b * 2) * amp, bobX = Math.cos(b) * amp * 0.35, roll = Math.sin(b) * lerp(0.004, 0.007, this.runBlend) * moving;
    this.gaitBounce = bobY;
    const breathe = Math.sin(this._time * 1.35) * 0.0025 * (1 - moving * 0.7), cam = this.camera, cos = Math.cos(this._camYaw), sin = Math.sin(this._camYaw);
    const tx = this.pos.x + bobX * cos, ty = this.pos.y + bobY + breathe - this.jumpCrouch * 0.09, tz = this.pos.z - bobX * sin;
    this._camPos.x = tx; this._camPos.y += (ty - this._camPos.y) * kPos; this._camPos.z = tz;

    const rC = 0.45, cx = this._camPos.x, cz = this._camPos.z, tH = this.terrain;
    const minCamY = Math.max(
      tH.height(cx, cz),
      tH.height(cx + rC, cz), tH.height(cx - rC, cz),
      tH.height(cx, cz + rC), tH.height(cx, cz - rC)
    ) + 0.45;
    if (this._camPos.y < minCamY) this._camPos.y = minCamY;
    cam.position.copy(this._camPos);
    cam.rotation.set(this._camPitch, this._camYaw, roll, 'YXZ');
    const nextFov = lerp(cam.fov, this._baseFov + this.runBlend * 3.0, response(5.0, dt));
    if (Math.abs(nextFov - cam.fov) > 1e-3) { cam.fov = nextFov; cam.updateProjectionMatrix(); }
  }

  get trailT() { this.terrain.sampleField(this.pos.x, this.pos.z, this._q); return this._q.t; }
  dispose() { if (this._detach) this._detach(); }
}
