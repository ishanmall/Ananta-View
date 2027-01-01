import * as THREE from "three";
import type { CameraBasis, GLProgram, ShadowMapRenderer, SkySystem } from "../sky/sky.ts";
import { makeProgram } from "../sky/sky.ts";
// @ts-ignore Vite raw GLSL import
import HOUSE_GLSL from "./house.glsl?raw";
import { parseHouseShaders, buildHouseMeshes } from "./house-helpers.js";

export interface HouseOptions {
  x: number;
  y: number;
  z: number;
}

interface GPU {
  vao: WebGLVertexArrayObject;
  bufs: WebGLBuffer[];
  count: number;
}

export interface HouseHit {
  id: string;
  label: string;
  dist: number;
}

export interface HouseSitPose {
  x: number;
  y: number;
  z: number;
  eye: number;
  yaw: number;
}

export interface HouseActionResult {
  message: string;
  sit?: HouseSitPose;
}

interface InteractBox {
  id: string;
  cx: number; cy: number; cz: number;
  hx: number; hy: number; hz: number;
  getLabel: () => string;
  onUse: () => HouseActionResult;
}

const THERMO_MODES: Array<{ name: string; col: [number, number, number] }> = [
  { name: "Warm 2800K", col: [1.0, 0.84, 0.62] },
  { name: "Neutral 4000K", col: [1.0, 0.96, 0.90] },
  { name: "Cool 5500K", col: [0.82, 0.92, 1.0] }
];

export class HouseSystem {
  readonly gl: WebGL2RenderingContext;
  readonly sky: SkySystem;
  readonly origin: THREE.Vector3;

  private readonly prog: GLProgram;
  private readonly depthProg: GLProgram;
  private readonly poolProg: GLProgram;
  private readonly gpu: Record<string, GPU> = {};
  private readonly poolGpu: GPU;
  private readonly tmpMat = new THREE.Matrix4();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpScale = new THREE.Vector3(1, 1, 1);
  private readonly tmpEuler = new THREE.Euler();

  frontOpen = false;
  patioOpen = false;
  balconyOpen = false;
  fridgeOpen = false;
  wardrobeOpen = false;
  blindsDown = false;
  lightsOn = true;
  tvOn = true;
  fireplaceOn = true;
  fanOn = true;
  tapOn = false;
  stoveOn = false;
  coffeeOn = false;
  showerOn = false;
  laptopOn = true;
  bbqOn = false;
  speakerOn = false;
  poolLightsOn = true;
  awningOpen = true;
  thermoIdx = 0;
  elevTarget = 0;

  private frontP = 0;
  private patioP = 0;
  private balconyP = 0;
  private fridgeP = 0;
  private wardP = 0;
  private blindsP = 0;
  elevY = 0;
  private fanAngle = 0;
  private time = 0;
  private splashAge = 10;

  private readonly targets: InteractBox[];

  constructor(gl: WebGL2RenderingContext, sky: SkySystem, opts: HouseOptions) {
    this.gl = gl;
    this.sky = sky;
    this.origin = new THREE.Vector3(opts.x, opts.y, opts.z);

    const { VS, DEPTH, FS, POOL_VS, POOL_FS } = parseHouseShaders(HOUSE_GLSL);
    this.prog = makeProgram(gl, VS, FS) as GLProgram;
    this.depthProg = makeProgram(gl, VS, DEPTH) as GLProgram;
    this.poolProg = makeProgram(gl, POOL_VS, POOL_FS) as GLProgram;

    const meshes = buildHouseMeshes();
    for (const [k, m] of Object.entries(meshes)) {
      if (k === "poolWater") continue;
      this.gpu[k] = this.upload(m as any);
    }
    this.poolGpu = this.uploadPool(meshes.poolWater);

    const ox = this.origin.x, oy = this.origin.y, oz = this.origin.z;

    this.targets = [
      {
        id: "frontDoor", cx: -0.9, cy: 1.2, cz: 5.0, hx: 0.75, hy: 1.3, hz: 0.45,
        getLabel: () => `Front Door — [E] to ${this.frontOpen ? "Close" : "Open"}`,
        onUse: () => { this.frontOpen = !this.frontOpen; return { message: `Front Door ${this.frontOpen ? "Opened" : "Closed"}` }; }
      },
      {
        id: "patioDoor", cx: -2.6, cy: 1.3, cz: -5.0, hx: 2.0, hy: 1.3, hz: 0.45,
        getLabel: () => `Patio Door — [E] to ${this.patioOpen ? "Close" : "Open"}`,
        onUse: () => { this.patioOpen = !this.patioOpen; return { message: `Patio Door ${this.patioOpen ? "Opened" : "Closed"}` }; }
      },
      {
        id: "balconyDoor", cx: -1.9, cy: 4.65, cz: 5.0, hx: 1.35, hy: 1.3, hz: 0.45,
        getLabel: () => `Balcony Door — [E] to ${this.balconyOpen ? "Close" : "Open"}`,
        onUse: () => { this.balconyOpen = !this.balconyOpen; return { message: `Balcony Door ${this.balconyOpen ? "Opened" : "Closed"}` }; }
      },
      {
        id: "fridge", cx: 0.65, cy: 1.14, cz: -4.45, hx: 0.55, hy: 1.15, hz: 0.48,
        getLabel: () => `Fridge — [E] to ${this.fridgeOpen ? "Close" : "Open"}`,
        onUse: () => { this.fridgeOpen = !this.fridgeOpen; return { message: `Fridge ${this.fridgeOpen ? "Opened" : "Closed"}` }; }
      },
      {
        id: "wardrobe", cx: -0.2, cy: 4.6, cz: -4.55, hx: 1.05, hy: 1.2, hz: 0.42,
        getLabel: () => `Wardrobe — [E] to ${this.wardrobeOpen ? "Close" : "Open"}`,
        onUse: () => { this.wardrobeOpen = !this.wardrobeOpen; return { message: `Wardrobe ${this.wardrobeOpen ? "Opened" : "Closed"}` }; }
      },
      {
        id: "tap", cx: 2.3, cy: 1.2, cz: -4.55, hx: 0.35, hy: 0.35, hz: 0.35,
        getLabel: () => `Kitchen Tap — [E] to turn water ${this.tapOn ? "OFF" : "ON"}`,
        onUse: () => { this.tapOn = !this.tapOn; return { message: `Kitchen Tap ${this.tapOn ? "Running" : "Off"}` }; }
      },
      {
        id: "stove", cx: 4.1, cy: 1.02, cz: -4.5, hx: 0.55, hy: 0.25, hz: 0.35,
        getLabel: () => `Stove Burners — [E] to ${this.stoveOn ? "Cool" : "Heat"}`,
        onUse: () => { this.stoveOn = !this.stoveOn; return { message: `Stove Burners ${this.stoveOn ? "Heating" : "Off"}` }; }
      },
      {
        id: "coffee", cx: 1.55, cy: 1.15, cz: -4.5, hx: 0.32, hy: 0.32, hz: 0.32,
        getLabel: () => `Espresso Machine — [E] to ${this.coffeeOn ? "Stop" : "Brew"}`,
        onUse: () => { this.coffeeOn = !this.coffeeOn; return { message: `Espresso ${this.coffeeOn ? "Brewing" : "Stopped"}` }; }
      },
      {
        id: "blinds", cx: 2.8, cy: 1.7, cz: 4.9, hx: 1.9, hy: 1.1, hz: 0.35,
        getLabel: () => `Motorized Blinds — [E] to ${this.blindsDown ? "Raise" : "Lower"}`,
        onUse: () => { this.blindsDown = !this.blindsDown; return { message: `Blinds ${this.blindsDown ? "Lowered" : "Raised"}` }; }
      },
      {
        id: "thermostat", cx: 0.32, cy: 1.55, cz: 4.82, hx: 0.35, hy: 0.35, hz: 0.25,
        getLabel: () => `Smart Thermostat (${THERMO_MODES[this.thermoIdx].name}) — [E] to cycle`,
        onUse: () => {
          this.thermoIdx = (this.thermoIdx + 1) % THERMO_MODES.length;
          return { message: `Lighting Tone: ${THERMO_MODES[this.thermoIdx].name}` };
        }
      },
      {
        id: "speaker", cx: 5.6, cy: 0.76, cz: 2.9, hx: 0.35, hy: 0.38, hz: 0.35,
        getLabel: () => `Smart Speaker LED — [E] to turn ${this.speakerOn ? "OFF" : "ON"}`,
        onUse: () => { this.speakerOn = !this.speakerOn; return { message: `Speaker Equalizer ${this.speakerOn ? "ON" : "OFF"}` }; }
      },
      {
        id: "shower", cx: -5.2, cy: 4.9, cz: -4.1, hx: 0.65, hy: 1.2, hz: 0.65,
        getLabel: () => `Rain Shower — [E] to turn ${this.showerOn ? "OFF" : "ON"}`,
        onUse: () => { this.showerOn = !this.showerOn; return { message: `Rain Shower ${this.showerOn ? "Running" : "Off"}` }; }
      },
      {
        id: "laptop", cx: -0.9, cy: 4.25, cz: 1.2, hx: 0.45, hy: 0.35, hz: 0.4,
        getLabel: () => `Study Laptop — [E] to ${this.laptopOn ? "Sleep" : "Wake"}`,
        onUse: () => { this.laptopOn = !this.laptopOn; return { message: `Laptop ${this.laptopOn ? "Awake" : "Sleeping"}` }; }
      },
      {
        id: "bbq", cx: -5.1, cy: 0.85, cz: -6.8, hx: 0.7, hy: 0.65, hz: 0.5,
        getLabel: () => `BBQ Grill — [E] to ${this.bbqOn ? "Extinguish" : "Light"}`,
        onUse: () => { this.bbqOn = !this.bbqOn; return { message: `BBQ Grill ${this.bbqOn ? "Lit" : "Off"}` }; }
      },
      {
        id: "elevator", cx: -2.85, cy: 2.4, cz: -1.1, hx: 0.9, hy: 3.6, hz: 0.9,
        getLabel: () => `Glass Elevator — [E] to go ${this.elevTarget === 0 ? "Upstairs" : "Downstairs"}`,
        onUse: () => { this.elevTarget = this.elevTarget === 0 ? 1 : 0; return { message: `Elevator moving to ${this.elevTarget === 1 ? "2nd Floor" : "Ground Floor"}` }; }
      },
      {
        id: "tv", cx: 5.75, cy: 1.55, cz: 1.8, hx: 0.45, hy: 0.75, hz: 1.15,
        getLabel: () => `Smart TV — [E] to turn ${this.tvOn ? "OFF" : "ON"}`,
        onUse: () => { this.tvOn = !this.tvOn; return { message: `Smart TV ${this.tvOn ? "ON" : "OFF"}` }; }
      },
      {
        id: "fireplace", cx: 5.3, cy: 0.75, cz: -0.3, hx: 0.65, hy: 0.65, hz: 0.85,
        getLabel: () => `Fireplace — [E] to ${this.fireplaceOn ? "Extinguish" : "Ignite"}`,
        onUse: () => { this.fireplaceOn = !this.fireplaceOn; return { message: `Fireplace ${this.fireplaceOn ? "Lit" : "Extinguished"}` }; }
      },
      {
        id: "lights", cx: 2.8, cy: 5.2, cz: 2.0, hx: 1.0, hy: 1.0, hz: 1.0,
        getLabel: () => `House Lights — [E] to turn ${this.lightsOn ? "OFF" : "ON"}`,
        onUse: () => { this.lightsOn = !this.lightsOn; return { message: `House Lights ${this.lightsOn ? "ON" : "OFF"}` }; }
      },
      {
        id: "fan", cx: 3.0, cy: 6.2, cz: -2.6, hx: 1.0, hy: 0.6, hz: 1.0,
        getLabel: () => `Ceiling Fan — [E] to ${this.fanOn ? "Stop" : "Start"}`,
        onUse: () => { this.fanOn = !this.fanOn; return { message: `Ceiling Fan ${this.fanOn ? "Running" : "Stopped"}` }; }
      },
      {
        id: "awning", cx: -2.6, cy: 3.0, cz: -6.1, hx: 2.2, hy: 0.5, hz: 1.3,
        getLabel: () => `Patio Awning — [E] to ${this.awningOpen ? "Retract" : "Extend"}`,
        onUse: () => { this.awningOpen = !this.awningOpen; return { message: `Patio Awning ${this.awningOpen ? "Extended" : "Retracted"}` }; }
      },
      {
        id: "pool", cx: 9.4, cy: 0.12, cz: 0.3, hx: 2.0, hy: 0.45, hz: 3.2,
        getLabel: () => `Pool — [E] to Splash & Toggle Lights`,
        onUse: () => { this.splashAge = 0.01; this.poolLightsOn = !this.poolLightsOn; return { message: `Pool Splash! Underwater Lights ${this.poolLightsOn ? "ON" : "OFF"}` }; }
      },
      {
        id: "stool1", cx: 1.9, cy: 0.72, cz: -1.75, hx: 0.35, hy: 0.45, hz: 0.35,
        getLabel: () => "Sit on Bar Stool",
        onUse: () => ({ message: "Sitting on Bar Stool (WASD to stand up)", sit: { x: ox + 1.9, y: oy + 0.08, z: oz - 1.75, eye: 1.28, yaw: 0 } })
      },
      {
        id: "stool2", cx: 2.8, cy: 0.72, cz: -1.75, hx: 0.35, hy: 0.45, hz: 0.35,
        getLabel: () => "Sit on Bar Stool",
        onUse: () => ({ message: "Sitting on Bar Stool (WASD to stand up)", sit: { x: ox + 2.8, y: oy + 0.08, z: oz - 1.75, eye: 1.28, yaw: 0 } })
      },
      {
        id: "stool3", cx: 3.7, cy: 0.72, cz: -1.75, hx: 0.35, hy: 0.45, hz: 0.35,
        getLabel: () => "Sit on Bar Stool",
        onUse: () => ({ message: "Sitting on Bar Stool (WASD to stand up)", sit: { x: ox + 3.7, y: oy + 0.08, z: oz - 1.75, eye: 1.28, yaw: 0 } })
      },
      {
        id: "sofa", cx: 1.7, cy: 0.45, cz: 1.8, hx: 0.85, hy: 0.45, hz: 1.4,
        getLabel: () => `Sofa — [E] to Sit`,
        onUse: () => ({ message: "Sitting on Sofa (WASD to stand up)", sit: { x: ox + 1.7, y: oy + 0.08, z: oz + 1.8, eye: 1.05, yaw: -Math.PI / 2 } })
      },
      {
        id: "bed", cx: 4.45, cy: 3.85, cz: -2.6, hx: 1.15, hy: 0.45, hz: 1.05,
        getLabel: () => `Master Bed — [E] to Rest`,
        onUse: () => ({ message: "Resting on Bed (WASD to stand up)", sit: { x: ox + 4.6, y: oy + 3.44, z: oz - 2.6, eye: 0.95, yaw: Math.PI / 2 } })
      }
    ];
  }

  private upload(m: { pos: Float32Array; norm: Float32Array; col: Float32Array; idx: Uint32Array }): GPU {
    const gl = this.gl;
    const vao = gl.createVertexArray()!;
    const bufs: WebGLBuffer[] = [];
    gl.bindVertexArray(vao);
    const bind = (loc: number, arr: Float32Array, sz: number) => {
      const b = gl.createBuffer()!;
      bufs.push(b);
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, arr, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, sz, gl.FLOAT, false, 0, 0);
    };
    bind(0, m.pos, 3);
    bind(1, m.norm, 3);
    bind(2, m.col, 4);
    const ib = gl.createBuffer()!;
    bufs.push(ib);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.idx, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return { vao, bufs, count: m.idx.length };
  }

  private uploadPool(m: { pos: Float32Array; idx: Uint32Array }): GPU {
    const gl = this.gl;
    const vao = gl.createVertexArray()!;
    const bufs: WebGLBuffer[] = [];
    gl.bindVertexArray(vao);
    const vb = gl.createBuffer()!;
    bufs.push(vb);
    gl.bindBuffer(gl.ARRAY_BUFFER, vb);
    gl.bufferData(gl.ARRAY_BUFFER, m.pos, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    const ib = gl.createBuffer()!;
    bufs.push(ib);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.idx, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return { vao, bufs, count: m.idx.length };
  }

  update(dt: number): void {
    this.time += dt;
    if (this.splashAge < 10) this.splashAge += dt;
    const k = Math.min(1, dt * 6.0);
    this.frontP += ((this.frontOpen ? 1 : 0) - this.frontP) * k;
    this.patioP += ((this.patioOpen ? 1 : 0) - this.patioP) * k;
    this.balconyP += ((this.balconyOpen ? 1 : 0) - this.balconyP) * k;
    this.fridgeP += ((this.fridgeOpen ? 1 : 0) - this.fridgeP) * k;
    this.wardP += ((this.wardrobeOpen ? 1 : 0) - this.wardP) * k;
    this.blindsP += ((this.blindsDown ? 1 : 0) - this.blindsP) * Math.min(1, dt * 4.0);
    this.elevY += (this.elevTarget * 3.4 - this.elevY) * Math.min(1, dt * 3.2);
    if (this.fanOn) this.fanAngle += dt * 7.5;
  }

  getFloorY(wx: number, wz: number, currentFeetY: number): number | null {
    const lx = wx - this.origin.x;
    const lz = wz - this.origin.z;
    if (lx < -6.4 || lx > 11.4 || lz < -9.2 || lz > 7.4) return null;

    const relY = currentFeetY - this.origin.y;

    // Elevator platform
    if (Math.abs(lx - (-2.85)) < 0.68 && Math.abs(lz - (-1.1)) < 0.68) {
      return this.origin.y + this.elevY + 0.08;
    }

    // Walkable staircase
    if (lx >= -5.65 && lx <= -3.55 && lz >= -2.75 && lz <= 2.35) {
      const t = Math.max(0, Math.min(1, (2.2 - lz) / 4.8));
      return this.origin.y + t * 3.4 + 0.08;
    }

    // Upper floor (respects stairwell & lift cutout)
    if (relY > 2.0) {
      const onBalcony = lz >= 4.7 && lz <= 7.35 && lx >= -5.85 && lx <= 0.25;
      const onBackLeft = lx >= -5.85 && lx <= -2.1 && lz >= -4.85 && lz <= -2.55;
      const onLiftBack = lx >= -3.6 && lx <= -2.1 && lz >= -2.6 && lz <= -1.78;
      const onRightBed = lx >= -2.1 && lx <= 5.85 && lz >= -4.85 && lz <= -0.2;
      const onFrontMezz = lx >= -3.6 && lx <= 0.45 && lz >= -0.4 && lz <= 4.9;
      if (onBalcony || onBackLeft || onLiftBack || onRightBed || onFrontMezz) {
        // Climbable Master Bed
        if (lx >= 3.35 && lx <= 5.55 && lz >= -3.6 && lz <= -1.6) return this.origin.y + 3.98;
        return this.origin.y + 3.44;
      }
    }

    // Ground floor + climbable chairs, sofa, coffee table, bar stools & loungers
    if (lx >= -6.25 && lx <= 6.25 && lz >= -9.35 && lz <= 6.25) {
      if ((lx >= 1.1 && lx <= 2.1 && lz >= 0.4 && lz <= 3.2) || (lx >= 1.45 && lx <= 3.05 && lz >= 2.25 && lz <= 3.2)) {
        return this.origin.y + 0.46; // Sofa
      }
      if (lx >= 2.72 && lx <= 3.88 && lz >= 0.72 && lz <= 2.28) {
        return this.origin.y + 0.48; // Coffee table
      }
      for (const bx of [1.9, 2.8, 3.7]) {
        if (Math.abs(lx - bx) <= 0.34 && Math.abs(lz - (-1.75)) <= 0.34) {
          return this.origin.y + 0.72; // Bar stools
        }
      }
      return this.origin.y + 0.08;
    }

    // Poolside sun loungers
    for (const lzr of [-1.0, 1.5]) {
      if (lx >= 6.0 && lx <= 7.75 && Math.abs(lz - lzr) <= 0.42) return this.origin.y + 0.32;
    }
    return null;
  }

  constrainMove(oldX: number, oldZ: number, newX: number, newZ: number, feetY: number): { x: number; z: number } {
    const ox = this.origin.x, oz = this.origin.z;
    let lx = newX - ox, lz = newZ - oz;
    if (lx < -7.0 || lx > 12.0 || lz < -9.5 || lz > 8.0) return { x: newX, z: newZ };

    const relY = feetY - this.origin.y;
    const up = relY > 2.0;
    const R = 0.22;

    // Solid AABB boxes [minX, maxX, minZ, maxZ]
    const boxes: Array<[number, number, number, number]> = [
      // Left & Right full-height exterior walls
      [-6.16, -5.84, -5.15, 5.15],
      [5.84, 6.16, -5.15, 5.15],
      // Elevator glass shaft walls (back, left, right; open at front z = -0.42)
      [-3.58, -2.12, -1.86, -1.70],
      [-3.60, -3.46, -1.82, -0.42],
      [-2.24, -2.10, -1.82, -0.42]
    ];

    if (!up) {
      // Ground floor Front Wall (z = 5.0) with Front Door gap (-1.5..-0.3)
      boxes.push([-6.0, -1.5, 4.86, 5.14], [-0.3, 6.0, 4.86, 5.14]);
      if (!this.frontOpen) boxes.push([-1.5, -0.3, 4.86, 5.14]);

      // Ground floor Back Wall (z = -5.0) with full Patio Door gap (-4.62..-0.58)
      boxes.push([-6.0, -4.62, -5.12, -4.88], [-0.58, 6.0, -5.12, -4.88]);
      if (!this.patioOpen) boxes.push([-4.62, -0.58, -5.12, -4.88]);

      // Ground floor solid furniture (Kitchen counter, Fridge, Island, Fireplace, TV console)
      boxes.push(
        [1.15, 5.65, -4.90, -4.10],
        [0.15, 1.15, -4.88, -4.04],
        [1.30, 4.30, -3.15, -1.98],
        [5.15, 5.95, -1.05, 0.45],
        [5.35, 5.95, 0.50, 3.15]
      );
    } else {
      // Upper floor Front Wall (z = 5.0) with full Balcony Door gap (-3.22..-0.58)
      boxes.push([-6.0, -3.22, 4.88, 5.12], [-0.58, 6.0, 4.88, 5.12]);
      if (!this.balconyOpen) boxes.push([-3.22, -0.58, 4.88, 5.12]);

      // Upper floor Back Wall (z = -5.0)
      boxes.push([-6.0, 6.0, -5.14, -4.86]);

      // Balcony glass railings & Mezzanine glass railings
      boxes.push(
        [-5.85, 0.25, 7.20, 7.36],
        [-5.86, -5.70, 5.0, 7.32],
        [0.10, 0.26, 5.0, 7.32],
        [0.42, 0.56, -0.25, 4.85],
        [0.45, 5.85, -0.30, -0.14]
      );

      // Ensuite frosted glass wall & wardrobe
      boxes.push(
        [-2.32, -2.18, -4.85, -2.40],
        [-1.22, 0.82, -4.88, -4.22]
      );
    }

    for (let pass = 0; pass < 3; pass++) {
      for (const [x0, x1, z0, z1] of boxes) {
        const ex0 = x0 - R, ex1 = x1 + R, ez0 = z0 - R, ez1 = z1 + R;
        if (lx > ex0 && lx < ex1 && lz > ez0 && lz < ez1) {
          const dl = lx - ex0, dr = ex1 - lx, db = lz - ez0, df = ez1 - lz;
          const m = Math.min(dl, dr, db, df);
          if (m === dl) lx = ex0;
          else if (m === dr) lx = ex1;
          else if (m === db) lz = ez0;
          else lz = ez1;
        }
      }
    }

    return { x: ox + lx, z: oz + lz };
  }

  getNearestInteractable(wx: number, wy: number, wz: number, maxDist = 2.9): HouseHit | null {
    const lx = wx - this.origin.x, ly = wy - this.origin.y, lz = wz - this.origin.z;
    let best: HouseHit | null = null;
    for (const t of this.targets) {
      const dx = Math.max(0, Math.abs(lx - t.cx) - t.hx);
      const dy = Math.max(0, Math.abs(ly - t.cy) - t.hy);
      const dz = Math.max(0, Math.abs(lz - t.cz) - t.hz);
      const d = Math.hypot(dx, dy * 0.7, dz);
      if (d <= maxDist && (!best || d < best.dist)) {
        best = { id: t.id, label: t.getLabel(), dist: d };
      }
    }
    return best;
  }

  raycast(origin: [number, number, number], dir: [number, number, number], maxDist = 11): HouseHit | null {
    const roX = origin[0] - this.origin.x, roY = origin[1] - this.origin.y, roZ = origin[2] - this.origin.z;
    const dx = dir[0], dy = dir[1], dz = dir[2];
    let best: HouseHit | null = null;

    for (const t of this.targets) {
      let tmin = 0, tmax = maxDist;
      const slab = (ro: number, d: number, mn: number, mx: number) => {
        if (Math.abs(d) < 1e-6) return ro >= mn && ro <= mx;
        let t1 = (mn - ro) / d, t2 = (mx - ro) / d;
        if (t1 > t2) { const q = t1; t1 = t2; t2 = q; }
        tmin = Math.max(tmin, t1);
        tmax = Math.min(tmax, t2);
        return tmin <= tmax;
      };
      if (
        slab(roX, dx, t.cx - t.hx, t.cx + t.hx) &&
        slab(roY, dy, t.cy - t.hy, t.cy + t.hy) &&
        slab(roZ, dz, t.cz - t.hz, t.cz + t.hz)
      ) {
        if (!best || tmin < best.dist) {
          best = { id: t.id, label: t.getLabel(), dist: tmin };
        }
      }
    }
    return best;
  }

  interact(id: string): HouseActionResult | null {
    const t = this.targets.find(x => x.id === id);
    return t ? t.onUse() : null;
  }

  private setModel(u: Record<string, WebGLUniformLocation | null>, dx = 0, dy = 0, dz = 0, ry = 0, sx = 1, sy = 1, sz = 1): void {
    this.tmpPos.set(this.origin.x + dx, this.origin.y + dy, this.origin.z + dz);
    this.tmpEuler.set(0, ry, 0);
    this.tmpQuat.setFromEuler(this.tmpEuler);
    this.tmpScale.set(sx, sy, sz);
    this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
    this.gl.uniformMatrix4fv(u.uModel, false, this.tmpMat.elements);
  }

  private draw(key: string): void {
    const g = this.gpu[key];
    this.gl.bindVertexArray(g.vao);
    this.gl.drawElements(this.gl.TRIANGLES, g.count, this.gl.UNSIGNED_INT, 0);
  }

  renderDepth(lightVP: Float32Array): void {
    const gl = this.gl, u = this.depthProg.u;
    gl.useProgram(this.depthProg.p);
    gl.uniformMatrix4fv(u.uVP, false, lightVP);
    this.setModel(u, 0, 0, 0);
    this.draw("opaque");
    this.setModel(u, -1.5, 0.04, 5.0, -this.frontP * 1.75);
    this.draw("frontDoor");
    this.setModel(u, -2.85, this.elevY, -1.1);
    this.draw("elevCab");
    gl.bindVertexArray(null);
  }

  render(cam: CameraBasis, matVP: Float32Array, shadows?: ShadowMapRenderer | null): void {
    const gl = this.gl, u = this.prog.u, s = this.sky.state;
    const L = this.sky.getLighting(cam.pos);
    const tc = THERMO_MODES[this.thermoIdx].col;

    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    gl.useProgram(this.prog.p);

    gl.uniformMatrix4fv(u.uVP, false, matVP);
    gl.uniform3fv(u.uSun, s.sun);
    gl.uniform3fv(u.uMoon, s.moon);
    gl.uniform3fv(u.uCam, cam.pos);
    gl.uniform3fv(u.uSunCol, L.sunCol);
    gl.uniform3fv(u.uMoonCol, L.moonCol);
    gl.uniform3fv(u.uSkyAmb, L.skyAmbient);
    gl.uniform3fv(u.uGndAmb, L.groundAmbient);
    gl.uniform1f(u.uRain, s.rain);
    gl.uniform1f(u.uTime, this.time);
    gl.uniform1f(u.uFlash, s.flash);
    gl.uniform3f(u.uInteriorPos, this.origin.x + 2.2, this.origin.y + 3.2, this.origin.z + 0.5);
    gl.uniform3f(u.uInteriorCol, tc[0], tc[1], tc[2]);
    gl.uniform1f(u.uInteriorInt, this.lightsOn ? 2.1 : 0.0);
    gl.uniform1i(u.uShadowMap, 8);
    if (shadows) {
      gl.uniform1f(u.uHasShadow, 1);
      shadows.bind(u, 8);
    } else {
      gl.uniform1f(u.uHasShadow, 0);
    }

    gl.uniform1f(u.uAlpha, 1.0);
    gl.uniform3f(u.uEmissive, 0, 0, 0);
    this.setModel(u, 0, 0, 0);
    this.draw("opaque");

    this.setModel(u, -1.5, 0.04, 5.0, -this.frontP * 1.75);
    this.draw("frontDoor");

    this.setModel(u, 0.18, 1.14, -4.06, -this.fridgeP * 1.75);
    this.draw("fridgeDoor");

    this.setModel(u, -1.18, 4.6, -4.24, -this.wardP * 1.7);
    this.draw("wardDoorL");
    this.setModel(u, 0.78, 4.6, -4.24, this.wardP * 1.7);
    this.draw("wardDoorR");

    const bScale = 0.06 + this.blindsP * 0.94;
    this.setModel(u, 2.8, 2.76, 4.86, 0, 1, bScale, 1);
    this.draw("blindLiving");
    this.setModel(u, 2.9, 5.92, -4.86, 0, 1, bScale, 1);
    this.draw("blindBed");

    this.setModel(u, -2.85, this.elevY, -1.1);
    this.draw("elevCab");

    this.setModel(u, 3.0, 6.25, -2.6, this.fanAngle);
    this.draw("fan");

    gl.uniform3f(u.uEmissive, this.stoveOn ? 1.8 : 0, this.stoveOn ? 0.35 : 0, 0);
    this.setModel(u, 4.1, 0.99, -4.5);
    this.draw("stoveBurners");

    gl.uniform3f(u.uEmissive, this.tvOn ? 0.25 : 0, this.tvOn ? 0.65 : 0, this.tvOn ? 1.15 : 0);
    this.setModel(u, 5.77, 1.55, 1.8);
    this.draw("tvScreen");

    gl.uniform3f(u.uEmissive, this.laptopOn ? 0.15 : 0, this.laptopOn ? 0.55 : 0, this.laptopOn ? 0.95 : 0);
    this.setModel(u, -0.9, 4.29, 1.11);
    this.draw("laptopScreen");

    if (this.fireplaceOn) {
      const flk = 0.85 + Math.sin(this.time * 16.0) * 0.2;
      gl.uniform3f(u.uEmissive, 2.4, 0.95, 0.15);
      this.setModel(u, 5.18, 0.68, -0.3, 0, 1, flk, 1);
      this.draw("flame");
    }

    if (this.bbqOn) {
      const flk = 0.8 + Math.sin(this.time * 12.0) * 0.2;
      gl.uniform3f(u.uEmissive, 2.2, 0.65, 0.1);
      this.setModel(u, -5.1, 0.98, -6.8, 0, 1.6, flk * 0.5, 0.55);
      this.draw("flame");
    }

    gl.uniform3f(u.uEmissive, this.lightsOn ? 1.8 : 0.05, this.lightsOn ? 1.55 : 0.05, this.lightsOn ? 1.1 : 0.05);
    this.setModel(u, 2.8, 5.4, 2.0);
    this.draw("lamp");

    gl.uniform3f(u.uEmissive, 0, 0, 0);
    this.setModel(u, 9.4, 0.16 + Math.sin(this.time * 1.8) * 0.025, 0.8);
    this.draw("floatLounger");
    this.setModel(u, -2.6, 3.05, -5.15, 0, 1, 1, this.awningOpen ? 1.0 : 0.12);
    this.draw("awning");

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.uniform3f(u.uEmissive, 0, 0, 0);
    gl.uniform1f(u.uAlpha, 0.34);

    this.setModel(u, 0, 0, 0);
    this.draw("glass");

    this.setModel(u, -1.6 - this.patioP * 1.8, 1.32, -5.0);
    this.draw("patioDoor");

    this.setModel(u, -1.25 - this.balconyP * 1.15, 4.65, 5.0);
    this.draw("balconyDoor");

    if (this.tapOn) {
      gl.uniform1f(u.uAlpha, 0.65);
      this.setModel(u, 2.3, 1.12, -4.42);
      this.draw("tapWater");
    }
    if (this.showerOn) {
      gl.uniform1f(u.uAlpha, 0.45);
      this.setModel(u, -5.2, 4.65, -4.1);
      this.draw("showerSpray");
    }
    if (this.coffeeOn) {
      gl.uniform1f(u.uAlpha, 0.42);
      const lift = (this.time * 0.4) % 0.35;
      this.setModel(u, 1.55, 1.45 + lift, -4.5, 0, 1 + lift, 1, 1 + lift);
      this.draw("steamPuff");
    }

    const pu = this.poolProg.u;
    gl.useProgram(this.poolProg.p);
    gl.uniformMatrix4fv(pu.uVP, false, matVP);
    this.setModel(pu, 9.4, 0.11, 0.3);
    gl.uniform3fv(pu.uSun, s.sun);
    gl.uniform3fv(pu.uMoon, s.moon);
    gl.uniform3fv(pu.uCam, cam.pos);
    gl.uniform3fv(pu.uSunCol, L.sunCol);
    gl.uniform3fv(pu.uMoonCol, L.moonCol);
    gl.uniform3fv(pu.uSkyAmb, L.skyAmbient);
    gl.uniform1f(pu.uTime, this.time);
    gl.uniform1f(pu.uRain, s.rain);
    gl.uniform1f(pu.uSplashAge, this.splashAge);
    gl.uniform1f(pu.uPoolLights, this.poolLightsOn ? 1.0 : 0.0);
    gl.bindVertexArray(this.poolGpu.vao);
    gl.drawElements(gl.TRIANGLES, this.poolGpu.count, gl.UNSIGNED_INT, 0);

    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
  }

  dispose(): void {
    const gl = this.gl;
    gl.deleteProgram(this.prog.p);
    gl.deleteProgram(this.depthProg.p);
    gl.deleteProgram(this.poolProg.p);
    for (const g of Object.values(this.gpu)) {
      gl.deleteVertexArray(g.vao);
      g.bufs.forEach(b => gl.deleteBuffer(b));
    }
    gl.deleteVertexArray(this.poolGpu.vao);
    this.poolGpu.bufs.forEach(b => gl.deleteBuffer(b));
  }
}
