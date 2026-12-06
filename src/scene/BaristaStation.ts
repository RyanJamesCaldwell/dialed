import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import {
  createAnodizedBlackMaterial,
  createBrushedSteelMaterial,
  createChromeMaterial,
  createContactShadowMaterial,
  createMatteBlackBodyMaterial,
  createMatteCeramicMaterial,
  createRectContactShadowMaterial,
  createRoastedBeanMaterial,
  createWalnutMaterial,
} from './materials';
import type { GamePhase } from './PrepVisuals';
import type { PrepState } from '../sim/extraction';

/** Average weight of a single specialty espresso roasted coffee bean (grams). */
export const GRAMS_PER_BEAN = 0.13;

/**
 * Procedural 3D roasted coffee bean geometry (plump half-ovoid with sculpted center cleft).
 */
function createCoffeeBeanGeometry(): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(0.0044, 12, 10);
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    // Elongate along Z (bean length ~10mm), flatten slightly along Y, narrow along X
    x *= 0.84;
    z *= 1.18;
    if (y < 0) {
      // Flatter underside with a carved center crease/cleft along Z
      y *= 0.42;
      const cleft = Math.exp(-Math.pow(x / 0.0009, 2)) * (1 - Math.min(1, Math.abs(z) / 0.0052));
      y += cleft * 0.0014;
    } else {
      y *= 0.72;
    }
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a high-res canvas texture for the physical rotating 3D grind-size adjustment collar.
 */
function createGrindCollarTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#18181b';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Subtle machined knurling lines along bottom half
  ctx.fillStyle = '#252529';
  for (let x = 0; x < canvas.width; x += 6) {
    ctx.fillRect(x, 78, 2, 46);
  }

  // Fine calibration ticks & numbers 1..8 across the collar circumference
  ctx.strokeStyle = '#d6c6b2';
  ctx.fillStyle = '#f3e7d8';
  ctx.font = '600 32px "SF Mono", ui-monospace, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const totalTicks = 80;
  for (let i = 0; i < totalTicks; i++) {
    const x = (i / totalTicks) * canvas.width;
    const isMajor = i % 10 === 0;
    ctx.lineWidth = isMajor ? 3 : 1.5;
    ctx.beginPath();
    ctx.moveTo(x, 12);
    ctx.lineTo(x, isMajor ? 34 : 24);
    ctx.stroke();

    if (isMajor) {
      const num = Math.floor(i / 10) + 1;
      ctx.fillText(String(num), x + 16, 52);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Procedural high-contrast dark roasted coffee bean mass texture for the canister interior volume.
 * Overlapping glossy roasted beans with deep dark crevices and dark perimeter edge shading.
 */
function createJarBeanMassTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  // Deep espresso crevice background
  ctx.fillStyle = '#070201';
  ctx.fillRect(0, 0, 256, 256);

  const shades = ['#1e0c05', '#2a1207', '#160803', '#34170a', '#230e06'];
  for (let i = 0; i < 360; i++) {
    const x = (i * 73 + (i % 7) * 19 + (i % 13) * 5) % 256;
    const y = (i * 47 + (i % 11) * 13 + (i % 5) * 7) % 256;
    const rx = 6.8 + (i % 5) * 1.15;
    const ry = 4.4 + (i % 4) * 0.78;
    const ang = ((i * 37) % 314) / 100;

    for (const ox of [-256, 0, 256]) {
      for (const oy of [-256, 0, 256]) {
        const cx = x + ox;
        const cy = y + oy;
        if (cx < -18 || cx > 274 || cy < -18 || cy > 274) continue;

        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(ang);

        // Deep drop-shadow crevice around each overlapping bean
        ctx.fillStyle = 'rgba(4, 1, 0, 0.85)';
        ctx.beginPath();
        ctx.ellipse(0.9, 1.1, rx + 0.8, ry + 0.8, 0, 0, Math.PI * 2);
        ctx.fill();

        // Rounded bean bump gradient (brighter roasted crown, darkened rim)
        const grad = ctx.createRadialGradient(-rx * 0.22, -ry * 0.25, ry * 0.12, 0, 0, rx);
        grad.addColorStop(0, shades[i % shades.length]);
        grad.addColorStop(0.68, '#170904');
        grad.addColorStop(1, '#080301');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();

        // Crisp dark bean cleft line
        ctx.strokeStyle = '#050201';
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(-rx * 0.74, 0);
        ctx.quadraticCurveTo(0, (i % 2 === 0 ? 1 : -1) * 1.4, rx * 0.74, 0);
        ctx.stroke();

        // Crisp warm coffee-oil specular glint along upper shoulder
        ctx.fillStyle = 'rgba(138, 76, 36, 0.22)';
        ctx.beginPath();
        ctx.ellipse(-rx * 0.2, -ry * 0.34, rx * 0.38, ry * 0.2, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 2);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Single pre-deformed low-poly organic coffee clump geometry (watertight deterministic perturbation).
 */
function createOrganicClumpGeometry(radius = 0.0009): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(radius, 1);
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const invR = 1 / (Math.hypot(x, y, z) || 1);
    const nx = x * invR;
    const ny = y * invR;
    const nz = z * invR;
    const n1 = Math.sin(nx * 5.7 + ny * 3.1) * Math.cos(nz * 4.9 - nx * 2.3);
    const n2 = Math.sin(ny * 8.3 - nz * 6.1) * Math.cos(nx * 7.2 + ny * 4.4);
    const disp = 1.0 + n1 * 0.24 + n2 * 0.11;
    pos.setXYZ(i, x * disp, y * disp * 0.84, z * disp);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Granular dark-roast espresso stream textures (scrolling color + softly feathered alpha mask).
 */
function createGroundsRibbonTextures(): {
  colorTex: THREE.CanvasTexture;
  alphaTex: THREE.CanvasTexture;
} {
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = 128;
  colorCanvas.height = 256;
  const cCtx = colorCanvas.getContext('2d')!;
  cCtx.fillStyle = '#241107';
  cCtx.fillRect(0, 0, 128, 256);

  // Soft vertical granular falling streaks
  for (let i = 0; i < 420; i++) {
    const x = (i * 41 + (i % 9) * 13) % 128;
    const y = (i * 67 + (i % 13) * 17) % 256;
    const w = 1.5 + (i % 3) * 1.1;
    const h = 6 + (i % 7) * 3.2;
    cCtx.fillStyle =
      i % 4 === 0 ? '#3a1d0d' : i % 3 === 0 ? '#180a04' : '#2c1509';
    cCtx.fillRect(x, y, w, h);
    if (y + h > 256) cCtx.fillRect(x, y - 256, w, h);
  }
  // Fine fluffy flecks
  for (let i = 0; i < 650; i++) {
    const x = (i * 53 + 7) % 128;
    const y = (i * 89 + 19) % 256;
    cCtx.fillStyle = i % 2 === 0 ? 'rgba(72, 38, 18, 0.5)' : 'rgba(14, 6, 2, 0.55)';
    cCtx.fillRect(x, y, 2, 2);
  }

  const colorTex = new THREE.CanvasTexture(colorCanvas);
  colorTex.wrapS = THREE.RepeatWrapping;
  colorTex.wrapT = THREE.RepeatWrapping;
  colorTex.colorSpace = THREE.SRGBColorSpace;

  const alphaCanvas = document.createElement('canvas');
  alphaCanvas.width = 64;
  alphaCanvas.height = 256;
  const aCtx = alphaCanvas.getContext('2d')!;
  aCtx.fillStyle = '#000000';
  aCtx.fillRect(0, 0, 64, 256);

  // Solid core stream with soft organic top/bottom taper (no lace-like rectangular holes)
  const grad = aCtx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0.0, '#101010');
  grad.addColorStop(0.08, '#ffffff');
  grad.addColorStop(0.86, '#f6f6f6');
  grad.addColorStop(1.0, '#181818');
  aCtx.fillStyle = grad;
  aCtx.fillRect(0, 0, 64, 256);

  // Subtle vertical feathery streaks only near top/bottom edges
  for (let i = 0; i < 120; i++) {
    const x = (i * 29 + (i % 5) * 3) % 64;
    const isTop = i % 2 === 0;
    const y = isTop ? (i * 7) % 28 : 220 + ((i * 11) % 34);
    const w = 1 + (i % 2);
    const h = 4 + (i % 5) * 2;
    aCtx.fillStyle = i % 3 === 0 ? 'rgba(0,0,0,0.55)' : 'rgba(255,255,255,0.45)';
    aCtx.fillRect(x, y, w, h);
  }

  const alphaTex = new THREE.CanvasTexture(alphaCanvas);
  alphaTex.wrapS = THREE.RepeatWrapping;
  alphaTex.wrapT = THREE.RepeatWrapping;

  return { colorTex, alphaTex };
}

function evalCubicBezier(
  p0: THREE.Vector3,
  p1: THREE.Vector3,
  p2: THREE.Vector3,
  p3: THREE.Vector3,
  t: number,
  out: THREE.Vector3,
): THREE.Vector3 {
  const u = 1 - t;
  const uu = u * u;
  const tt = t * t;
  const w0 = uu * u;
  const w1 = 3 * uu * t;
  const w2 = 3 * u * tt;
  const w3 = tt * t;
  return out.set(
    w0 * p0.x + w1 * p1.x + w2 * p2.x + w3 * p3.x,
    w0 * p0.y + w1 * p1.y + w2 * p2.y + w3 * p3.y,
    w0 * p0.z + w1 * p1.z + w2 * p2.z + w3 * p3.z,
  );
}

export interface PourToHopperCallbacks {
  onLift?: () => void;
  onPourTick?: () => void;
  onSetDown?: () => void;
  onComplete?: () => void;
}

interface PourToHopperState {
  elapsed: number;
  duration: number;
  totalBeans: number;
  pouredSoFar: number;
  lifted: boolean;
  setDownFired: boolean;
  lastTickSoundElapsed: number;
  callbacks?: PourToHopperCallbacks;
}

interface FallingBean {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Euler;
  rotVel: THREE.Vector3;
  floorY: number;
}

interface FallingGround {
  x: number;
  y: number;
  z: number;
  vy: number;
  scale: number;
}

interface ScoopTransfer {
  direction: 'to_cup' | 'to_canister';
  elapsed: number;
  duration: number;
  totalBeans: number;
  transferredSoFar: number;
  spawnAccum: number;
  onDeltaBeans: (delta: number) => void;
  onDone?: () => void;
}

/**
 * Specialty barista prep bench sitting to the left of the espresso machine on the walnut bar:
 * 1. Airtight vacuum bean canister (Fellow Atmos-style) packed with 340 settled 3D roasted beans + open lid
 * 2. Pole-free lathe stainless coffee scoop with real two-way canister <-> dosing cup transfer animations
 * 3. Beveled digital prep scale (live LED with realistic settle) + matte ceramic dosing cup
 * 4. Single-dose espresso grinder (Niche/DF64-style) with rotating numbered 3D collar & closed stainless spout
 */
export class BaristaStation {
  readonly group = new THREE.Group();

  // Counter surface y = -0.025 (matching EspressoScene counter top)
  static readonly COUNTER_Y = -0.025;
  static readonly CANISTER_POS = new THREE.Vector3(-0.468, -0.025, 0.018);
  static readonly SCALE_POS = new THREE.Vector3(-0.355, -0.025, 0.048);
  static readonly GRINDER_POS = new THREE.Vector3(-0.245, -0.025, -0.068);
  // Portafilter seat position directly beneath the grinder chute (clear of grinder body & steam wand)
  static readonly GRINDER_FORK_WORLD = new THREE.Vector3(-0.245, 0.022, 0.034);

  private beanGeo: THREE.BufferGeometry;
  private beanMat: THREE.Material;

  // Airtight canister, packed inner bean mass + sculpted top bean layer + lid
  private canisterLid = new THREE.Group();
  private lidOpenProgress = 1;
  private jarBeans!: THREE.InstancedMesh;
  private jarCoreMesh!: THREE.Mesh;
  private maxJarBeans = 48;

  // Dosing cup group (animated for hopper pour) + instanced beans (up to 170 beans -> ~22g)
  private dosingCupGroup = new THREE.Group();
  private cupContactShadow!: THREE.Mesh;
  private cupBeans!: THREE.InstancedMesh;
  private cupBeanMatrices: THREE.Matrix4[] = [];
  private activeCupBeans = 0;
  private maxCupBeans = 170;
  private activePour: PourToHopperState | null = null;
  private static readonly DOSING_CUP_TARE_GRAMS = 62.4;

  // Scoop + visible beans riding inside scoop bowl + falling beans
  private scoopGroup = new THREE.Group();
  private scoopBeans!: THREE.InstancedMesh;
  private scoopBeanMatrices: THREE.Matrix4[] = [];
  private activeScoopBeans = 0;
  private maxScoopBeans = 26;
  private fallingBeansMesh!: THREE.InstancedMesh;
  private fallingBeans: FallingBean[] = [];
  private lastActiveFallingBeans = 0;
  private hadFallingBeans = false;
  private hadFallingGrounds = false;
  private activeTransfer: ScoopTransfer | null = null;
  private lastCupBeanCount = 0;

  // Prep scale live LED (with realistic slight digital settle)
  private prepScaleCanvas: HTMLCanvasElement;
  private prepScaleCtx: CanvasRenderingContext2D;
  private prepScaleTex: THREE.CanvasTexture;
  private displayedScaleWeight = 0;
  private lastRenderedScaleText = '';

  // Grinder rotating collar + vibrating head + tapered grounds ribbon & sparse clumps
  private grinderHead = new THREE.Group();
  private grindCollarMesh!: THREE.Mesh;
  private hopperBeans!: THREE.InstancedMesh;
  private hopperBeanBase: Array<{
    pos: THREE.Vector3;
    rot: THREE.Euler;
    scale: number;
    matrix: THREE.Matrix4;
  }> = [];
  private activeHopperBeans = 0;
  private hopperWasJittering = false;
  private maxHopperBeans = 28;
  private groundsRibbonMesh!: THREE.Mesh;
  private groundsRibbonGeo!: THREE.BufferGeometry;
  private groundsRibbonBasePos!: Float32Array;
  private groundsRibbonColorTex!: THREE.CanvasTexture;
  private groundsRibbonAlphaTex!: THREE.CanvasTexture;
  private fallingGroundsMesh!: THREE.InstancedMesh;
  private fallingGrounds: FallingGround[] = [];
  private dummy = new THREE.Object3D();
  private readonly zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);

  // Pre-allocated waypoints & scratch math objects (zero per-tick allocations in update())
  private readonly scoopRestPos = new THREE.Vector3(
    BaristaStation.CANISTER_POS.x + 0.036,
    BaristaStation.CANISTER_POS.y + 0.126,
    BaristaStation.CANISTER_POS.z + 0.028,
  );
  private readonly canisterDipPos = new THREE.Vector3(
    BaristaStation.CANISTER_POS.x + 0.002,
    BaristaStation.CANISTER_POS.y + 0.094,
    BaristaStation.CANISTER_POS.z + 0.002,
  );
  private readonly canisterAbovePos = new THREE.Vector3(
    BaristaStation.CANISTER_POS.x + 0.002,
    BaristaStation.CANISTER_POS.y + 0.152,
    BaristaStation.CANISTER_POS.z + 0.002,
  );
  private readonly cupDipPos = new THREE.Vector3(
    BaristaStation.SCALE_POS.x - 0.004,
    BaristaStation.SCALE_POS.y + 0.056,
    BaristaStation.SCALE_POS.z,
  );
  private readonly cupAbovePos = new THREE.Vector3(
    BaristaStation.SCALE_POS.x - 0.012,
    BaristaStation.SCALE_POS.y + 0.118,
    BaristaStation.SCALE_POS.z,
  );
  private readonly cupRestPos = new THREE.Vector3(
    BaristaStation.SCALE_POS.x,
    BaristaStation.SCALE_POS.y + 0.0158,
    BaristaStation.SCALE_POS.z,
  );
  private readonly pourLiftP1 = new THREE.Vector3(
    BaristaStation.SCALE_POS.x,
    BaristaStation.SCALE_POS.y + 0.18,
    BaristaStation.SCALE_POS.z - 0.004,
  );
  private readonly pourLiftP2 = new THREE.Vector3(-0.322, 0.262, -0.014);
  private readonly pourHoverPos = new THREE.Vector3(-0.288, 0.232, -0.031);
  private readonly pourReturnP1 = new THREE.Vector3(-0.320, 0.244, 0.002);
  private readonly pourReturnP2 = new THREE.Vector3(
    BaristaStation.SCALE_POS.x,
    BaristaStation.SCALE_POS.y + 0.145,
    BaristaStation.SCALE_POS.z + 0.006,
  );
  private readonly hopperMouthWorld = new THREE.Vector3(-0.245, 0.175, -0.031);
  private readonly scratchPos = new THREE.Vector3();
  private readonly scratchLip = new THREE.Vector3();
  private readonly scratchOrigin = new THREE.Vector3();
  private readonly scratchVecA = new THREE.Vector3();
  private readonly scratchEuler = new THREE.Euler();
  private readonly scratchQuat = new THREE.Quaternion();
  private readonly scratchMat4 = new THREE.Matrix4();

  constructor(scene: THREE.Scene) {
    this.beanGeo = createCoffeeBeanGeometry();
    this.beanMat = createRoastedBeanMaterial();

    this.prepScaleCanvas = document.createElement('canvas');
    this.prepScaleCanvas.width = 256;
    this.prepScaleCanvas.height = 64;
    this.prepScaleCtx = this.prepScaleCanvas.getContext('2d')!;
    this.prepScaleTex = new THREE.CanvasTexture(this.prepScaleCanvas);
    this.prepScaleTex.colorSpace = THREE.SRGBColorSpace;
    this.renderPrepScale(0);

    this.buildAirtightCanister();
    this.buildScoopAndFallingBeans();
    this.buildPrepScaleAndDosingCup();
    this.buildSingleDoseGrinder();

    scene.add(this.group);
  }

  private buildAirtightCanister(): void {
    const matteBlack = createMatteBlackBodyMaterial();
    const chrome = createChromeMaterial();
    const contactShadowMat = createContactShadowMaterial();
    const canister = new THREE.Group();
    canister.position.copy(BaristaStation.CANISTER_POS);

    // Grounded contact shadow under canister on walnut bar
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(0.118, 0.118), contactShadowMat);
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.0005;
    canister.add(shadow);

    // Matte black base plinth (static — no shadow casting)
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.0442, 0.0452, 0.016, 44), matteBlack);
    base.position.y = 0.008;
    base.castShadow = false;
    base.receiveShadow = true;
    canister.add(base);

    // Opaque matte-black powder-coated airtight vacuum canister wall (Fellow Atmos style)
    const canisterWallMat = matteBlack.clone();
    canisterWallMat.side = THREE.DoubleSide;
    const canisterWall = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0438, 0.0442, 0.097, 44, 1, true),
      canisterWallMat,
    );
    canisterWall.position.y = 0.064;
    canisterWall.receiveShadow = true;
    canister.add(canisterWall);

    // Subtle recessed machined accent band near top of opaque canister
    const accentBand = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0441, 0.0441, 0.0045, 44, 1, true),
      chrome,
    );
    accentBand.position.y = 0.104;
    canister.add(accentBand);

    // Upper stainless sealing rim
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.0438, 0.0019, 12, 48), chrome);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 0.112;
    canister.add(rim);

    // Dark roasted-coffee-textured inner mass cylinder+dome slightly inset inside the smoked glass
    // Replaces ~290 hidden interior beans (~63k tris) with ~240 tris while keeping the exact silhouette
    const massPts = [
      new THREE.Vector2(0.001, 0.0),
      new THREE.Vector2(0.0398, 0.0),
      new THREE.Vector2(0.0402, 0.028),
      new THREE.Vector2(0.0402, 0.056),
      new THREE.Vector2(0.0365, 0.0595),
      new THREE.Vector2(0.022, 0.0622),
      new THREE.Vector2(0.001, 0.0632),
    ];
    const massGeo = new THREE.LatheGeometry(massPts, 24);
    const massMat = new THREE.MeshStandardMaterial({
      map: createJarBeanMassTexture(),
      color: 0x9e8c7e,
      roughness: 0.48,
      metalness: 0.04,
      envMapIntensity: 0.28,
    });
    this.jarCoreMesh = new THREE.Mesh(massGeo, massMat);
    this.jarCoreMesh.position.y = 0.016;
    this.jarCoreMesh.receiveShadow = true;
    canister.add(this.jarCoreMesh);

    // 48 sculpted roasted coffee beans sitting cleanly on top of the inner mass dome
    const placements: Array<{ y: number; matrix: THREE.Matrix4 }> = [];
    const lowerCapCount = 28;
    for (let i = 0; i < this.maxJarBeans; i++) {
      const isLower = i < lowerCapCount;
      let r: number;
      let ang: number;
      let y: number;
      if (isLower) {
        // Outer perimeter ring + mid ring framing the glass edge
        const isRing = i < 16;
        r = isRing
          ? 0.0325 + ((i * 13) % 4) * 0.0013
          : 0.014 + Math.sqrt(((i - 16) + 0.5) / 12) * 0.0165;
        ang = isRing ? (i / 16) * Math.PI * 2 + 0.14 : (i - 16) * 2.3999632 + 0.5;
        const dome = (1 - (r / 0.041) * (r / 0.041)) * 0.0046;
        y = 0.0005 + dome + Math.sin(i * 3.1) * 0.0009;
      } else {
        // Upper crown layer covering the top dome
        const k = i - lowerCapCount;
        const count = this.maxJarBeans - lowerCapCount;
        r = Math.sqrt((k + 0.5) / count) * 0.032;
        ang = k * 2.3999632 + 1.35;
        const dome = (1 - (r / 0.038) * (r / 0.038)) * 0.0052;
        y = 0.0042 + dome + Math.cos(i * 2.7) * 0.0008;
      }

      this.dummy.position.set(Math.cos(ang) * r, y, Math.sin(ang) * r);
      this.dummy.rotation.set(
        Math.sin(i * 2.3) * 0.58,
        (i * 1.618) % (Math.PI * 2),
        Math.cos(i * 1.9) * 0.52,
      );
      const s = 1.04 + ((i * 37) % 10) * 0.018;
      this.dummy.scale.setScalar(s);
      this.dummy.updateMatrix();
      placements.push({ y, matrix: this.dummy.matrix.clone() });
    }
    placements.sort((a, b) => a.y - b.y);

    this.jarBeans = new THREE.InstancedMesh(this.beanGeo, this.beanMat, this.maxJarBeans);
    this.jarBeans.castShadow = false;
    this.jarBeans.receiveShadow = true;
    for (let i = 0; i < placements.length; i++) {
      this.jarBeans.setMatrixAt(i, placements[i].matrix);
    }
    this.jarBeans.instanceMatrix.needsUpdate = true;
    this.jarBeans.computeBoundingSphere();
    this.jarBeans.position.y = 0.016 + 0.058;
    canister.add(this.jarBeans);

    // Fellow Atmos-style matte-black vacuum twist lid (static prop — no shadow casting)
    const lidBody = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.0445, 0.022, 44), matteBlack);
    lidBody.castShadow = false;
    this.canisterLid.add(lidBody);

    const gasket = new THREE.Mesh(
      new THREE.TorusGeometry(0.041, 0.0024, 10, 40),
      createAnodizedBlackMaterial(),
    );
    gasket.rotation.x = Math.PI / 2;
    gasket.position.y = -0.01;
    this.canisterLid.add(gasket);

    const vacDot = new THREE.Mesh(new THREE.CylinderGeometry(0.0038, 0.0038, 0.0012, 16), chrome);
    vacDot.position.set(0.022, 0.0112, 0.0);
    this.canisterLid.add(vacDot);

    this.canisterLid.position.set(0, 0.122, 0);
    canister.add(this.canisterLid);

    this.group.add(canister);
  }

  private buildScoopAndFallingBeans(): void {
    // Use isotropic brushed steel on the curved scoop bowl (no degenerate pole tangents -> zero WebGPU NaN!)
    const scoopSteel = createBrushedSteelMaterial({
      tint: 0xd4d2ce,
      baseRoughness: 0.24,
      anisotropy: 0,
      envMapIntensity: 0.85,
    });
    const walnut = createWalnutMaterial();

    // Pole-free LatheGeometry stainless coffee scoop bowl with rolled rim (radius never 0 at pole)
    const bowlPts = [
      new THREE.Vector2(0.0012, -0.0135),
      new THREE.Vector2(0.007, -0.013),
      new THREE.Vector2(0.013, -0.0095),
      new THREE.Vector2(0.0162, -0.003),
      new THREE.Vector2(0.0168, 0.002),
      new THREE.Vector2(0.0156, 0.0026),
      new THREE.Vector2(0.0148, -0.003),
      new THREE.Vector2(0.0118, -0.0086),
      new THREE.Vector2(0.006, -0.0118),
      new THREE.Vector2(0.0012, -0.0122),
    ];
    const bowl = new THREE.Mesh(new THREE.LatheGeometry(bowlPts, 32), scoopSteel);
    bowl.castShadow = true;
    bowl.receiveShadow = true;
    this.scoopGroup.add(bowl);

    // Up to 26 roasted beans visibly piled inside the scoop bowl during an active transfer
    this.scoopBeans = new THREE.InstancedMesh(this.beanGeo, this.beanMat, this.maxScoopBeans);
    for (let i = 0; i < this.maxScoopBeans; i++) {
      const layer = Math.floor(i / 9);
      const k = i % 9;
      const r = k === 0 ? 0.001 : (0.0055 + (k % 2) * 0.005) * (1 - layer * 0.14);
      const a = k * 2.3999 + layer * 1.1;
      const y = -0.008 + layer * 0.0044 + (k === 0 ? 0.002 : 0);
      this.dummy.position.set(Math.cos(a) * r, y, Math.sin(a) * r);
      this.dummy.rotation.set(Math.sin(i * 1.3) * 0.5, i * 1.4, Math.cos(i * 1.7) * 0.5);
      this.dummy.scale.setScalar(0.92);
      this.dummy.updateMatrix();
      this.scoopBeanMatrices.push(this.dummy.matrix.clone());
      this.scoopBeans.setMatrixAt(i, this.dummy.matrix);
    }
    this.scoopBeans.instanceMatrix.needsUpdate = true;
    this.scoopBeans.computeBoundingSphere();
    // Keep count = MAX_CAPACITY permanently for Three r174 WebGPU InstancedMesh; hide inactive slots via zero-scale
    for (let i = 0; i < this.maxScoopBeans; i++) {
      this.scoopBeans.setMatrixAt(i, this.zeroMatrix);
    }
    this.scoopBeans.instanceMatrix.needsUpdate = true;
    this.scoopBeans.visible = false;
    this.scoopGroup.add(this.scoopBeans);

    // Slender stainless neck + turned walnut scoop handle
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.002, 0.0025, 0.036, 14), scoopSteel);
    neck.rotation.z = Math.PI / 2;
    neck.position.set(-0.032, 0.001, 0);
    this.scoopGroup.add(neck);

    const handlePts = [
      new THREE.Vector2(0.0032, 0),
      new THREE.Vector2(0.005, 0.012),
      new THREE.Vector2(0.0056, 0.038),
      new THREE.Vector2(0.0048, 0.054),
      new THREE.Vector2(0.0012, 0.057),
    ];
    const handle = new THREE.Mesh(new THREE.LatheGeometry(handlePts, 20), walnut);
    handle.rotation.z = Math.PI / 2;
    handle.position.set(-0.048, 0.001, 0);
    handle.castShadow = true;
    this.scoopGroup.add(handle);

    this.scoopGroup.position.set(-0.415, 0.092, 0.044);
    this.group.add(this.scoopGroup);

    // 28 animated falling beans for scoop -> cup and cup -> canister transfers
    this.fallingBeansMesh = new THREE.InstancedMesh(this.beanGeo, this.beanMat, 28);
    this.fallingBeansMesh.frustumCulled = false;
    for (let i = 0; i < 28; i++) {
      this.fallingBeans.push({
        active: false,
        pos: new THREE.Vector3(0, -10, 0),
        vel: new THREE.Vector3(),
        rot: new THREE.Euler(),
        rotVel: new THREE.Vector3(),
        floorY: 0.01,
      });
      this.fallingBeansMesh.setMatrixAt(i, this.zeroMatrix);
    }
    this.fallingBeansMesh.instanceMatrix.needsUpdate = true;
    this.fallingBeansMesh.visible = false;
    this.group.add(this.fallingBeansMesh);
  }

  private buildPrepScaleAndDosingCup(): void {
    const scaleMat = createAnodizedBlackMaterial();
    const ceramic = createMatteCeramicMaterial();
    const rectShadow = createRectContactShadowMaterial(0.55);
    const cupShadow = createContactShadowMaterial();
    const scaleGroup = new THREE.Group();
    scaleGroup.position.copy(BaristaStation.SCALE_POS);

    // Grounded contact shadow under prep scale on walnut bar
    const scaleShad = new THREE.Mesh(new THREE.PlaneGeometry(0.122, 0.122), rectShadow);
    scaleShad.rotation.x = -Math.PI / 2;
    scaleShad.position.y = 0.0005;
    scaleGroup.add(scaleShad);

    // Sleek beveled Acaia-style digital prep scale (static — no shadow casting)
    const body = new THREE.Mesh(new RoundedBoxGeometry(0.098, 0.014, 0.098, 3, 0.0028), scaleMat);
    body.position.y = 0.007;
    body.castShadow = false;
    body.receiveShadow = true;
    scaleGroup.add(body);

    const pad = new THREE.Mesh(
      new RoundedBoxGeometry(0.086, 0.002, 0.086, 2, 0.0009),
      new THREE.MeshStandardMaterial({ color: 0x0b0b0d, roughness: 0.94, metalness: 0.0, envMapIntensity: 0.2 }),
    );
    pad.position.y = 0.0148;
    pad.receiveShadow = true;
    scaleGroup.add(pad);

    // Live glowing LED display on front bezel of prep scale
    const led = new THREE.Mesh(
      new THREE.PlaneGeometry(0.068, 0.011),
      new THREE.MeshBasicMaterial({ map: this.prepScaleTex, transparent: true }),
    );
    led.position.set(0, 0.0072, 0.0494);
    scaleGroup.add(led);

    // Contact shadow under ceramic dosing cup on scale pad (fades out when cup lifts to pour)
    this.cupContactShadow = new THREE.Mesh(new THREE.PlaneGeometry(0.056, 0.056), cupShadow);
    this.cupContactShadow.rotation.x = -Math.PI / 2;
    this.cupContactShadow.position.y = 0.016;
    scaleGroup.add(this.cupContactShadow);

    // Matte stoneware ceramic dosing cup sitting on the scale (grouped in world space for hopper pour choreography)
    const cupPts = [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(0.022, 0.0),
      new THREE.Vector2(0.0245, 0.004),
      new THREE.Vector2(0.0295, 0.042),
      new THREE.Vector2(0.0308, 0.048),
      new THREE.Vector2(0.0282, 0.049),
      new THREE.Vector2(0.0264, 0.042),
      new THREE.Vector2(0.0215, 0.006),
      new THREE.Vector2(0.0, 0.0055),
    ];
    const dosingCup = new THREE.Mesh(new THREE.LatheGeometry(cupPts, 48), ceramic);
    dosingCup.castShadow = true;
    dosingCup.receiveShadow = true;
    this.dosingCupGroup.add(dosingCup);

    // Precomputed densely settled pile of up to 170 whole roasted coffee beans inside the dosing cup
    // Mounds to ~35–38mm at 14.3g (110 beans) and ~39–42mm at 18g (138 beans) inside the 49mm rim
    const cupBaseY = 0.0088;
    const cupPlacements: Array<{ y: number; matrix: THREE.Matrix4 }> = [];
    const perLayer = 13;
    const layers = Math.ceil(this.maxCupBeans / perLayer);
    let idx = 0;
    for (let layer = 0; layer < layers && idx < this.maxCupBeans; layer++) {
      const baseLayerY = layer * 0.00285;
      const approxCupH = cupBaseY + baseLayerY;
      const innerR = 0.0215 + Math.min(1, Math.max(0, (approxCupH - 0.006) / 0.036)) * 0.0049;
      const layerMaxR = Math.max(0.0155, innerR - 0.0042);
      for (let k = 0; k < perLayer && idx < this.maxCupBeans; k++) {
        const u = (k + 0.5) / perLayer;
        const r = Math.sqrt(u) * layerMaxR;
        const ang = k * 2.3999632 + layer * 1.25;
        const dome = (1 - (r / (layerMaxR + 0.001)) ** 2) * 0.0052;
        const y = baseLayerY + dome + Math.sin(idx * 2.9) * 0.0007;

        this.dummy.position.set(Math.cos(ang) * r, y, Math.sin(ang) * r);
        this.dummy.rotation.set(
          Math.sin(idx * 1.9) * 0.52,
          (idx * 1.45) % (Math.PI * 2),
          Math.cos(idx * 2.7) * 0.48,
        );
        this.dummy.scale.setScalar(0.98 + ((idx * 29) % 10) * 0.018);
        this.dummy.updateMatrix();
        cupPlacements.push({ y, matrix: this.dummy.matrix.clone() });
        idx++;
      }
    }
    cupPlacements.sort((a, b) => a.y - b.y);

    this.cupBeans = new THREE.InstancedMesh(this.beanGeo, this.beanMat, this.maxCupBeans);
    this.cupBeans.position.y = cupBaseY;
    this.cupBeans.receiveShadow = true;
    for (let i = 0; i < cupPlacements.length; i++) {
      this.cupBeanMatrices.push(cupPlacements[i].matrix);
      this.cupBeans.setMatrixAt(i, cupPlacements[i].matrix);
    }
    this.cupBeans.instanceMatrix.needsUpdate = true;
    this.cupBeans.computeBoundingSphere();
    // Keep count = MAX_CAPACITY permanently for Three r174 WebGPU InstancedMesh; hide inactive slots via zero-scale
    for (let i = 0; i < this.maxCupBeans; i++) {
      this.cupBeans.setMatrixAt(i, this.zeroMatrix);
    }
    this.cupBeans.instanceMatrix.needsUpdate = true;
    this.cupBeans.visible = false;
    this.dosingCupGroup.add(this.cupBeans);

    this.dosingCupGroup.position.copy(this.cupRestPos);
    this.group.add(this.dosingCupGroup);

    this.group.add(scaleGroup);
  }

  private buildSingleDoseGrinder(): void {
    const matteBlack = createMatteBlackBodyMaterial();
    const steel = createBrushedSteelMaterial({ tint: 0xcac8c4, baseRoughness: 0.24 });
    const spoutSteel = createBrushedSteelMaterial({
      tint: 0xd0ceca,
      baseRoughness: 0.22,
      anisotropy: 0,
      envMapIntensity: 0.85,
    });
    const chrome = createChromeMaterial();
    const walnut = createWalnutMaterial();
    const rectShadow = createRectContactShadowMaterial(0.58);

    const grinder = new THREE.Group();
    grinder.position.copy(BaristaStation.GRINDER_POS);

    // Contact shadow under grinder pedestal
    const gShadow = new THREE.Mesh(new THREE.PlaneGeometry(0.132, 0.192), rectShadow);
    gShadow.rotation.x = -Math.PI / 2;
    gShadow.position.set(0, 0.0005, 0.03);
    grinder.add(gShadow);

    // Beveled walnut & matte-black pedestal base extending forward to cradle the portafilter fork (static — no shadow casting)
    const basePlinth = new THREE.Mesh(new RoundedBoxGeometry(0.102, 0.016, 0.16, 3, 0.003), matteBlack);
    basePlinth.position.set(0, 0.009, 0.03);
    basePlinth.castShadow = false;
    basePlinth.receiveShadow = true;
    grinder.add(basePlinth);

    const walnutTrim = new THREE.Mesh(new RoundedBoxGeometry(0.105, 0.006, 0.163, 2, 0.0015), walnut);
    walnutTrim.position.set(0, 0.003, 0.03);
    grinder.add(walnutTrim);

    // Brushed stainless portafilter fork prongs at the front of the grinder base
    const forkBar = new THREE.Mesh(new RoundedBoxGeometry(0.068, 0.006, 0.012, 2, 0.0015), steel);
    forkBar.position.set(0, 0.044, 0.056);
    grinder.add(forkBar);
    const prongGeo = new RoundedBoxGeometry(0.009, 0.005, 0.042, 2, 0.0014);
    const leftProng = new THREE.Mesh(prongGeo, steel);
    leftProng.position.set(-0.029, 0.044, 0.078);
    const rightProng = leftProng.clone();
    rightProng.position.x = 0.029;
    grinder.add(leftProng, rightProng);

    // Tilted cylindrical grinder motor & burr housing (DF64 / Niche-style 12° tilt)
    this.grinderHead.position.set(0, 0.016, 0.0);
    const bodyTilt = new THREE.Group();
    bodyTilt.rotation.x = 0.2;

    const motorBody = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.048, 0.145, 44), matteBlack);
    motorBody.position.y = 0.072;
    motorBody.castShadow = false;
    motorBody.receiveShadow = true;
    bodyTilt.add(motorBody);

    // Physical rotating 3D numbered knurled grind-adjustment collar
    const collarTex = createGrindCollarTexture();
    const collarMat = new THREE.MeshStandardMaterial({
      map: collarTex,
      roughness: 0.42,
      metalness: 0.65,
    });
    this.grindCollarMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0475, 0.0475, 0.024, 56, 1, true),
      collarMat,
    );
    this.grindCollarMesh.position.y = 0.148;
    bodyTilt.add(this.grindCollarMesh);

    const collarTop = new THREE.Mesh(new THREE.TorusGeometry(0.0465, 0.0022, 12, 48), chrome);
    collarTop.rotation.x = Math.PI / 2;
    collarTop.position.y = 0.16;
    bodyTilt.add(collarTop);

    // Crisp brass/amber index pointer on the front of the grinder body pointing up at the collar
    const pointer = new THREE.Mesh(
      new THREE.ConeGeometry(0.0032, 0.0085, 8),
      new THREE.MeshStandardMaterial({ color: 0xe6a866, metalness: 0.85, roughness: 0.25 }),
    );
    pointer.position.set(0, 0.132, 0.0485);
    bodyTilt.add(pointer);

    // Solid collar deck & dark burr throat sealing the top of the grind collar (zero floating gap)
    const collarDeck = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0468, 0.0468, 0.008, 44),
      matteBlack,
    );
    collarDeck.position.y = 0.155;
    collarDeck.receiveShadow = true;
    bodyTilt.add(collarDeck);

    const burrThroat = new THREE.Mesh(
      new THREE.CylinderGeometry(0.024, 0.022, 0.012, 28),
      new THREE.MeshBasicMaterial({ color: 0x060403 }),
    );
    burrThroat.position.y = 0.156;
    bodyTilt.add(burrThroat);

    // Single-dose stainless hopper funnel seated cleanly onto the grinder collar with machined flange
    const funnelPts = [
      new THREE.Vector2(0.0458, 0.158),
      new THREE.Vector2(0.0458, 0.1615),
      new THREE.Vector2(0.032, 0.1625),
      new THREE.Vector2(0.030, 0.164),
      new THREE.Vector2(0.0425, 0.185),
      new THREE.Vector2(0.0442, 0.1875),
      new THREE.Vector2(0.0412, 0.1875),
      new THREE.Vector2(0.0255, 0.161),
      new THREE.Vector2(0.0235, 0.156),
    ];
    const hopper = new THREE.Mesh(new THREE.LatheGeometry(funnelPts, 40), spoutSteel);
    hopper.castShadow = false;
    hopper.receiveShadow = true;
    bodyTilt.add(hopper);

    // Whole beans visible inside the single-dose hopper waiting to be ground (seated cleanly above burr throat)
    this.hopperBeans = new THREE.InstancedMesh(this.beanGeo, this.beanMat, this.maxHopperBeans);
    for (let i = 0; i < this.maxHopperBeans; i++) {
      const a = (i / this.maxHopperBeans) * Math.PI * 2 * 2.5;
      const r = Math.sqrt((i + 1) / this.maxHopperBeans) * 0.022;
      const pos = new THREE.Vector3(Math.cos(a) * r, 0.167 + (i % 4) * 0.0035, Math.sin(a) * r);
      const rot = new THREE.Euler(i * 0.8, i * 1.1, i * 0.6);
      const scale = 0.9;
      this.dummy.position.copy(pos);
      this.dummy.rotation.copy(rot);
      this.dummy.scale.setScalar(scale);
      this.dummy.updateMatrix();
      const matrix = this.dummy.matrix.clone();
      this.hopperBeanBase.push({ pos, rot, scale, matrix });
      this.hopperBeans.setMatrixAt(i, matrix);
    }
    this.hopperBeans.instanceMatrix.needsUpdate = true;
    this.hopperBeans.computeBoundingSphere();
    // Keep count = MAX_CAPACITY permanently for Three r174 WebGPU InstancedMesh; hide inactive slots via zero-scale
    for (let i = 0; i < this.maxHopperBeans; i++) {
      this.hopperBeans.setMatrixAt(i, this.zeroMatrix);
    }
    this.hopperBeans.instanceMatrix.needsUpdate = true;
    this.hopperBeans.visible = false;
    bodyTilt.add(this.hopperBeans);

    // Machined closed stainless exit spout (lathed thick-walled tube + dark interior bore)
    const chuteHousing = new THREE.Mesh(new RoundedBoxGeometry(0.024, 0.022, 0.026, 2, 0.003), matteBlack);
    chuteHousing.position.set(0, 0.104, 0.043);
    bodyTilt.add(chuteHousing);

    const spoutPts = [
      new THREE.Vector2(0.0098, 0.02),
      new THREE.Vector2(0.0098, -0.018),
      new THREE.Vector2(0.009, -0.02),
      new THREE.Vector2(0.0074, -0.02),
      new THREE.Vector2(0.0074, 0.018),
    ];
    const chute = new THREE.Mesh(new THREE.LatheGeometry(spoutPts, 24), spoutSteel);
    chute.rotation.x = -0.58;
    chute.position.set(0, 0.091, 0.062);
    chute.castShadow = true;
    bodyTilt.add(chute);

    const bore = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0072, 0.0072, 0.004, 16),
      new THREE.MeshBasicMaterial({ color: 0x050302 }),
    );
    bore.rotation.x = -0.58;
    bore.position.set(0, 0.097, 0.058);
    bodyTilt.add(bore);

    // Tactile silver power button on the lower front face of the grinder
    const pwrBtn = new THREE.Mesh(new THREE.CylinderGeometry(0.0085, 0.009, 0.004, 24), chrome);
    pwrBtn.rotation.x = Math.PI / 2;
    pwrBtn.position.set(0, 0.054, 0.047);
    bodyTilt.add(pwrBtn);

    this.grinderHead.add(bodyTilt);
    grinder.add(this.grinderHead);

    // Tapered falling grounds stream (realistic 5–7 mm diameter, front-facing solid granular coffee stream)
    const { colorTex, alphaTex } = createGroundsRibbonTextures();
    this.groundsRibbonColorTex = colorTex;
    this.groundsRibbonAlphaTex = alphaTex;
    this.groundsRibbonGeo = new THREE.CylinderGeometry(0.0022, 0.0036, 0.042, 12, 10, true);
    this.groundsRibbonBasePos = new Float32Array(
      (this.groundsRibbonGeo.getAttribute('position') as THREE.BufferAttribute).array as Float32Array,
    );
    const ribbonMat = new THREE.MeshStandardMaterial({
      map: colorTex,
      alphaMap: alphaTex,
      alphaTest: 0.45,
      transparent: false,
      roughness: 0.96,
      metalness: 0.0,
      side: THREE.FrontSide,
      depthWrite: true,
    });
    this.groundsRibbonMesh = new THREE.Mesh(this.groundsRibbonGeo, ribbonMat);
    this.groundsRibbonMesh.position.set(0, 0.064, 0.095);
    this.groundsRibbonMesh.rotation.x = 0.24;
    this.groundsRibbonMesh.visible = false;
    grinder.add(this.groundsRibbonMesh);

    // 28 sparse organic falling clump particles flanking the tapered grounds ribbon
    const clumpGeo = createOrganicClumpGeometry(0.00085);
    const groundMat = new THREE.MeshStandardMaterial({
      color: 0x261207,
      roughness: 0.94,
      metalness: 0.0,
    });
    const sparseClumpCount = 28;
    this.fallingGroundsMesh = new THREE.InstancedMesh(clumpGeo, groundMat, sparseClumpCount);
    this.fallingGroundsMesh.frustumCulled = false;
    for (let i = 0; i < sparseClumpCount; i++) {
      this.fallingGrounds.push({
        x: (Math.random() - 0.5) * 0.009,
        y: 0.084 - Math.random() * 0.042,
        z: 0.092 + (Math.random() - 0.5) * 0.009,
        vy: 0.22 + Math.random() * 0.16,
        scale: 0.55 + Math.random() * 0.75,
      });
      this.fallingGroundsMesh.setMatrixAt(i, this.zeroMatrix);
    }
    this.fallingGroundsMesh.instanceMatrix.needsUpdate = true;
    this.fallingGroundsMesh.visible = false;
    grinder.add(this.fallingGroundsMesh);

    this.group.add(grinder);
  }

  private renderPrepScale(weightGrams: number): void {
    const rawRounded = Math.round(weightGrams * 10) / 10;
    const rounded = Object.is(rawRounded, -0) ? 0 : rawRounded;
    const text = `${rounded.toFixed(1)}g`;
    if (text === this.lastRenderedScaleText) return;
    this.lastRenderedScaleText = text;

    const ctx = this.prepScaleCtx;
    ctx.fillStyle = '#070709';
    ctx.fillRect(0, 0, 256, 64);

    ctx.font = '600 22px "SF Mono", ui-monospace, monospace';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#8b7359';
    ctx.textAlign = 'left';
    ctx.fillText('TARE', 16, 34);

    ctx.font = '600 30px "SF Mono", ui-monospace, monospace';
    ctx.fillStyle =
      rounded < -0.5 ? '#d89b72' : Math.abs(rounded - 18.0) <= 0.25 ? '#88d493' : '#fff3e2';
    ctx.textAlign = 'right';
    ctx.fillText(text, 242, 34);

    this.prepScaleTex.needsUpdate = true;
  }

  private setCupBeanCount(n: number): void {
    const next = Math.max(0, Math.min(this.maxCupBeans, n));
    if (next === this.activeCupBeans) return;
    if (next > this.activeCupBeans) {
      for (let i = this.activeCupBeans; i < next; i++) {
        this.cupBeans.setMatrixAt(i, this.cupBeanMatrices[i]);
      }
    } else {
      for (let i = next; i < this.activeCupBeans; i++) {
        this.cupBeans.setMatrixAt(i, this.zeroMatrix);
      }
    }
    this.activeCupBeans = next;
    this.cupBeans.instanceMatrix.needsUpdate = true;
    this.cupBeans.visible = next > 0;
  }

  private setScoopBeanCount(n: number): void {
    const next = Math.max(0, Math.min(this.maxScoopBeans, n));
    if (next === this.activeScoopBeans) return;
    if (next > this.activeScoopBeans) {
      for (let i = this.activeScoopBeans; i < next; i++) {
        this.scoopBeans.setMatrixAt(i, this.scoopBeanMatrices[i]);
      }
    } else {
      for (let i = next; i < this.activeScoopBeans; i++) {
        this.scoopBeans.setMatrixAt(i, this.zeroMatrix);
      }
    }
    this.activeScoopBeans = next;
    this.scoopBeans.instanceMatrix.needsUpdate = true;
    this.scoopBeans.visible = next > 0;
  }

  private setHopperBeanCount(n: number): void {
    const next = Math.max(0, Math.min(this.maxHopperBeans, n));
    if (next === this.activeHopperBeans && !this.hopperWasJittering) return;
    for (let i = 0; i < next; i++) {
      this.hopperBeans.setMatrixAt(i, this.hopperBeanBase[i].matrix);
    }
    for (let i = next; i < this.maxHopperBeans; i++) {
      this.hopperBeans.setMatrixAt(i, this.zeroMatrix);
    }
    this.activeHopperBeans = next;
    this.hopperWasJittering = false;
    this.hopperBeans.instanceMatrix.needsUpdate = true;
    this.hopperBeans.visible = next > 0;
  }

  isTransferring(): boolean {
    return this.activeTransfer !== null;
  }

  isPouringToHopper(): boolean {
    return this.activePour !== null;
  }

  isCupLifted(): boolean {
    return this.activePour !== null && this.activePour.lifted;
  }

  /**
   * Starts the finite ceramic dosing cup -> single-dose grinder hopper pour choreography.
   * Phase 1 (0..0.28): Lift off scale along a cubic Bezier arc to above the hopper mouth.
   * Phase 2 (0.28..0.72): Tilt ~108° and cascade beans from cup into hopper with conserved inventory + final tap nudge.
   * Phase 3 (0.72..1.0): Return empty cup smoothly back to the scale with subtle spring settle.
   */
  startPourToHopper(beanCount: number, callbacks?: PourToHopperCallbacks): void {
    if (this.activePour) return;
    // Cancel any residual scoop motion cleanly
    if (this.activeTransfer) {
      this.activeTransfer = null;
      this.setScoopBeanCount(0);
    }

    const totalBeans = Math.max(0, Math.min(this.maxCupBeans, Math.round(beanCount)));
    this.setCupBeanCount(totalBeans);
    this.setHopperBeanCount(0);
    this.hopperBeans.position.y = 0;
    this.hopperBeans.rotation.y = 0;

    this.activePour = {
      elapsed: 0,
      duration: 1.85,
      totalBeans,
      pouredSoFar: 0,
      lifted: true,
      setDownFired: false,
      lastTickSoundElapsed: -1,
      callbacks,
    };

    // Fire onLift immediately so the scale can display negative tare weight (e.g. -62.4g)
    callbacks?.onLift?.();
  }

  /**
   * Immediately commits the exact final state of an active pour (cup back on scale, 0 cup beans, hopper filled)
   * without double-counting inventory or firing duplicate callbacks.
   */
  skipPourToHopper(): void {
    const pour = this.activePour;
    if (!pour) return;

    pour.pouredSoFar = pour.totalBeans;
    pour.lifted = false;
    this.setCupBeanCount(0);
    this.setHopperBeanCount(pour.totalBeans > 0 ? this.maxHopperBeans : 0);
    this.hopperBeans.position.y = 0;
    this.hopperBeans.rotation.y = 0;

    this.dosingCupGroup.position.copy(this.cupRestPos);
    this.dosingCupGroup.rotation.set(0, 0, 0);
    this.cupContactShadow.visible = true;
    this.cupContactShadow.scale.setScalar(1);

    // Clear any in-flight pour beans cleanly
    for (let i = 0; i < this.fallingBeans.length; i++) {
      this.fallingBeans[i].active = false;
    }
    if (this.lastActiveFallingBeans > 0) {
      for (let i = 0; i < this.lastActiveFallingBeans; i++) {
        this.fallingBeansMesh.setMatrixAt(i, this.zeroMatrix);
      }
      this.fallingBeansMesh.instanceMatrix.needsUpdate = true;
      this.lastActiveFallingBeans = 0;
    }
    this.fallingBeansMesh.visible = false;
    this.hadFallingBeans = false;

    this.displayedScaleWeight = 0;
    this.renderPrepScale(0);

    const callbacks = pour.callbacks;
    this.activePour = null;
    if (!pour.setDownFired) {
      pour.setDownFired = true;
      callbacks?.onSetDown?.();
    }
    callbacks?.onComplete?.();
  }

  /**
   * Starts a discrete physical scoop transfer between the airtight canister and the ceramic dosing cup.
   */
  startScoopTransfer(
    direction: 'to_cup' | 'to_canister',
    beanCount: number,
    onDeltaBeans: (delta: number) => void,
    onDone?: () => void,
  ): boolean {
    if (this.activeTransfer || beanCount <= 0) return false;
    this.activeTransfer = {
      direction,
      elapsed: 0,
      duration: beanCount <= 4 ? 1.05 : 1.55,
      totalBeans: beanCount,
      transferredSoFar: 0,
      spawnAccum: 0,
      onDeltaBeans,
      onDone,
    };
    return true;
  }

  private spawnFallingBeans(
    origin: THREE.Vector3,
    floorY: number,
    count: number,
    biasVel?: THREE.Vector3,
  ): void {
    let spawned = 0;
    for (const b of this.fallingBeans) {
      if (!b.active && spawned < count) {
        b.active = true;
        b.pos.set(
          origin.x + (Math.random() - 0.5) * 0.011,
          origin.y + (Math.random() - 0.5) * 0.005,
          origin.z + (Math.random() - 0.5) * 0.011,
        );
        b.vel.set(
          (biasVel ? biasVel.x : 0) + (Math.random() - 0.5) * 0.026,
          (biasVel ? biasVel.y : -0.025) - Math.random() * 0.03,
          (biasVel ? biasVel.z : 0) + (Math.random() - 0.5) * 0.026,
        );
        b.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
        b.rotVel.set(
          (Math.random() - 0.5) * 9,
          (Math.random() - 0.5) * 9,
          (Math.random() - 0.5) * 9,
        );
        b.floorY = floorY;
        spawned++;
      }
    }
  }

  triggerSingleBean(toCup: boolean): void {
    if (toCup) {
      const cupTopY = BaristaStation.SCALE_POS.y + 0.03 + (this.lastCupBeanCount / this.maxCupBeans) * 0.03;
      this.scratchOrigin.set(
        BaristaStation.SCALE_POS.x - 0.008,
        BaristaStation.SCALE_POS.y + 0.095,
        BaristaStation.SCALE_POS.z,
      );
      this.spawnFallingBeans(this.scratchOrigin, cupTopY, 1);
    } else {
      const jarTopY = BaristaStation.CANISTER_POS.y + 0.072;
      this.scratchOrigin.set(
        BaristaStation.CANISTER_POS.x + 0.008,
        BaristaStation.CANISTER_POS.y + 0.135,
        BaristaStation.CANISTER_POS.z,
      );
      this.spawnFallingBeans(this.scratchOrigin, jarTopY, 1);
    }
  }

  update(
    phase: GamePhase,
    prep: PrepState,
    cupBeanCount: number,
    grinding: boolean,
    grindProgress: number,
    dt: number,
    elapsed: number,
  ): void {
    this.lastCupBeanCount = cupBeanCount;

    // 1. Airtight canister lid opens smoothly during dose, seals shut afterwards
    const targetLidOpen = phase === 'dose' ? 1 : 0;
    this.lidOpenProgress += (targetLidOpen - this.lidOpenProgress) * Math.min(1, dt * 6);
    this.canisterLid.position.set(
      -0.078 * this.lidOpenProgress,
      0.122 - 0.111 * this.lidOpenProgress,
      -0.03 * this.lidOpenProgress,
    );
    this.canisterLid.rotation.z = 0.22 * this.lidOpenProgress;

    // 2. Canister mass & top bean layer settle smoothly as beans are scooped out
    const removedRatio = Math.min(1, cupBeanCount / this.maxCupBeans);
    const jarFill = 1.0 - removedRatio * 0.36;
    this.jarCoreMesh.scale.y = jarFill;
    this.jarCoreMesh.position.y = 0.016;
    this.jarBeans.position.y = 0.016 + 0.060 * jarFill - 0.002;
    this.jarBeans.count = this.maxJarBeans;

    // 2b. Dosing cup -> Grinder hopper pour choreography (or resting cup bean sync)
    if (this.activePour) {
      const pour = this.activePour;
      pour.elapsed += dt;
      const t = Math.min(1, pour.elapsed / pour.duration);

      if (t < 0.28) {
        // Phase 1: Lift cleanly off the scale along a cubic Bezier arc to above the hopper mouth
        const u = t / 0.28;
        const ease = u * u * (3 - 2 * u);
        evalCubicBezier(
          this.cupRestPos,
          this.pourLiftP1,
          this.pourLiftP2,
          this.pourHoverPos,
          ease,
          this.scratchPos,
        );
        this.dosingCupGroup.position.copy(this.scratchPos);
        this.dosingCupGroup.rotation.set(0, 0, THREE.MathUtils.lerp(0, -0.14, ease));

        const shadowScale = Math.max(0, 1 - u * 4);
        this.cupContactShadow.visible = shadowScale > 0.02;
        this.cupContactShadow.scale.setScalar(Math.max(0.01, shadowScale));
      } else if (t < 0.72) {
        // Phase 2: Tilt ~108° into hopper mouth + conserved bean cascade + tiny final tap nudge
        const u = (t - 0.28) / 0.44;
        let tiltZ: number;
        let tapOffsetY = 0;
        if (u < 0.24) {
          const k = u / 0.24;
          const ease = k * k * (3 - 2 * k);
          tiltZ = THREE.MathUtils.lerp(-0.14, -1.885, ease); // ~108°
        } else if (u < 0.82) {
          const k = (u - 0.24) / 0.58;
          tiltZ = THREE.MathUtils.lerp(-1.885, -1.945, k); // up to ~111.4°
          // Tiny final wrist tap nudge at end of tilt for the last bean
          if (u > 0.70) {
            const tapU = (u - 0.70) / 0.12;
            const nudge = Math.sin(tapU * Math.PI * 2) * Math.exp(-tapU * 2.2);
            tiltZ += nudge * 0.095;
            tapOffsetY = nudge * 0.0032;
          }
        } else {
          const k = (u - 0.82) / 0.18;
          const ease = k * k * (3 - 2 * k);
          tiltZ = THREE.MathUtils.lerp(-1.945, -0.35, ease);
        }

        this.dosingCupGroup.position.set(
          this.pourHoverPos.x,
          this.pourHoverPos.y + tapOffsetY,
          this.pourHoverPos.z,
        );
        this.dosingCupGroup.rotation.set(0, 0, tiltZ);
        this.cupContactShadow.visible = false;

        // Atomic conserved inventory transfer from cupBeans -> hopperBeans
        const pourFrac = THREE.MathUtils.smoothstep(u, 0.16, 0.78);
        const targetPoured = Math.min(pour.totalBeans, Math.round(pourFrac * pour.totalBeans));
        const delta = targetPoured - pour.pouredSoFar;
        if (delta > 0) {
          pour.pouredSoFar = targetPoured;
          const remaining = pour.totalBeans - pour.pouredSoFar;
          this.setCupBeanCount(remaining);

          const hopperCount =
            pour.totalBeans > 0
              ? Math.min(
                  this.maxHopperBeans,
                  Math.round((pour.pouredSoFar / pour.totalBeans) * this.maxHopperBeans),
                )
              : 0;
          this.setHopperBeanCount(hopperCount);
          this.hopperBeans.position.y = 0;
          this.hopperBeans.rotation.y = 0;

          // Transform cup lip (0.029, 0.048, 0) into world space using pre-allocated scratch math
          this.scratchEuler.set(0, 0, tiltZ);
          this.scratchQuat.setFromEuler(this.scratchEuler);
          this.scratchLip.set(0.029, 0.048, 0).applyQuaternion(this.scratchQuat).add(this.dosingCupGroup.position);
          // Slight inward bias toward hopper mouth center
          this.scratchVecA
            .subVectors(this.hopperMouthWorld, this.scratchLip)
            .multiplyScalar(0.9);
          this.scratchVecA.y = -0.055;
          this.spawnFallingBeans(this.scratchLip, 0.151, Math.min(3, delta), this.scratchVecA);

          if (pour.elapsed - pour.lastTickSoundElapsed >= 0.07) {
            pour.lastTickSoundElapsed = pour.elapsed;
            pour.callbacks?.onPourTick?.();
          }
        }
      } else {
        // Phase 3: Return empty cup smoothly back to the scale with subtle spring settle
        const u = (t - 0.72) / 0.28;
        if (u < 0.82) {
          const k = u / 0.82;
          const ease = k * k * (3 - 2 * k);
          evalCubicBezier(
            this.pourHoverPos,
            this.pourReturnP1,
            this.pourReturnP2,
            this.cupRestPos,
            ease,
            this.scratchPos,
          );
          this.dosingCupGroup.position.copy(this.scratchPos);
          this.dosingCupGroup.rotation.set(0, 0, THREE.MathUtils.lerp(-0.35, 0, ease));

          const shadowScale = Math.max(0, (k - 0.72) / 0.28);
          this.cupContactShadow.visible = shadowScale > 0.02;
          this.cupContactShadow.scale.setScalar(Math.max(0.01, shadowScale));
        } else {
          if (!pour.setDownFired) {
            pour.setDownFired = true;
            pour.lifted = false;
            pour.callbacks?.onSetDown?.();
          }
          const settleU = (u - 0.82) / 0.18;
          const spring = Math.sin(settleU * Math.PI * 2) * Math.exp(-settleU * 4.5);
          this.dosingCupGroup.position.set(
            this.cupRestPos.x,
            this.cupRestPos.y + Math.abs(spring) * 0.0018,
            this.cupRestPos.z,
          );
          this.dosingCupGroup.rotation.set(0, 0, spring * 0.018);
          this.cupContactShadow.visible = true;
          this.cupContactShadow.scale.setScalar(1);
        }
      }

      if (t >= 1) {
        this.setCupBeanCount(0);
        this.setHopperBeanCount(pour.totalBeans > 0 ? this.maxHopperBeans : 0);
        this.dosingCupGroup.position.copy(this.cupRestPos);
        this.dosingCupGroup.rotation.set(0, 0, 0);
        this.cupContactShadow.visible = true;
        this.cupContactShadow.scale.setScalar(1);
        pour.lifted = false;
        const callbacks = pour.callbacks;
        this.activePour = null;
        if (!pour.setDownFired) {
          pour.setDownFired = true;
          callbacks?.onSetDown?.();
        }
        callbacks?.onComplete?.();
      }
    } else {
      const visibleCupBeans = phase === 'dose' ? Math.max(0, Math.min(this.maxCupBeans, cupBeanCount)) : 0;
      this.setCupBeanCount(visibleCupBeans);
      this.dosingCupGroup.position.copy(this.cupRestPos);
      this.dosingCupGroup.rotation.set(0, 0, 0);
      this.cupContactShadow.visible = true;
      this.cupContactShadow.scale.setScalar(1);
    }

    // Realistic slight digital scale settle (displays negative tare weight while dosing cup is lifted!)
    const targetWeight = this.isCupLifted()
      ? -BaristaStation.DOSING_CUP_TARE_GRAMS
      : phase === 'dose' && !this.activePour
        ? prep.doseGrams
        : 0;
    this.displayedScaleWeight += (targetWeight - this.displayedScaleWeight) * Math.min(1, dt * 14);
    if (Math.abs(targetWeight - this.displayedScaleWeight) < 0.02) {
      this.displayedScaleWeight = targetWeight;
    }
    this.renderPrepScale(this.displayedScaleWeight);

    // 3. Discrete two-way coffee scoop animation (canister <-> dosing cup)
    const visibleCupBeans = this.activeCupBeans;
    this.scoopGroup.visible = phase === 'dose' && !this.activePour;
    if (this.activeTransfer && phase === 'dose' && !this.activePour) {
      const tr = this.activeTransfer;
      tr.elapsed += dt;
      const t = Math.min(1, tr.elapsed / tr.duration);
      const isToCup = tr.direction === 'to_cup';
      const srcDip = isToCup ? this.canisterDipPos : this.cupDipPos;
      const srcAbove = isToCup ? this.canisterAbovePos : this.cupAbovePos;
      const dstAbove = isToCup ? this.cupAbovePos : this.canisterAbovePos;

      let rotX = 0;
      let rotZ = -0.24;
      let rotY = -0.32;
      const visualScoopCap = Math.min(this.maxScoopBeans, Math.max(4, Math.round(tr.totalBeans * 0.5)));

      if (t < 0.12) {
        // Stage 1: Move cleanly above the source rim with handle angled UP (negative rotZ lifts -X handle)
        const u = t / 0.12;
        const ease = u * u * (3 - 2 * u);
        this.scratchPos.lerpVectors(this.scoopRestPos, srcAbove, ease);
        this.scratchPos.y += Math.sin(u * Math.PI) * 0.01;
        rotZ = THREE.MathUtils.lerp(-0.24, -0.74, ease);
        rotY = THREE.MathUtils.lerp(-0.32, isToCup ? -0.15 : 0.22, ease);
        this.setScoopBeanCount(0);
      } else if (t < 0.26) {
        // Stage 2: Descend vertically into the open mouth with handle tilted ~46° UP so it clears the rim
        const u = (t - 0.12) / 0.14;
        const ease = u * u * (3 - 2 * u);
        this.scratchPos.lerpVectors(srcAbove, srcDip, ease);
        rotZ = THREE.MathUtils.lerp(-0.74, -0.82, ease);
        rotY = isToCup ? -0.15 : 0.22;
        this.setScoopBeanCount(u > 0.45 ? Math.round(((u - 0.45) / 0.55) * visualScoopCap) : 0);

        if (!isToCup && u > 0.65 && tr.transferredSoFar === 0) {
          tr.transferredSoFar = tr.totalBeans;
          tr.onDeltaBeans(-tr.totalBeans);
        }
      } else if (t < 0.38) {
        // Stage 3: Lift strictly vertically out of the mouth until fully above the rim
        const u = (t - 0.26) / 0.12;
        const ease = u * u * (3 - 2 * u);
        this.scratchPos.lerpVectors(srcDip, srcAbove, ease);
        rotZ = THREE.MathUtils.lerp(-0.82, -0.32, ease);
        rotY = isToCup ? -0.15 : 0.22;
        this.setScoopBeanCount(visualScoopCap);
      } else if (t < 0.54) {
        // Stage 4: Carry horizontally above both rims from source to destination
        const u = (t - 0.38) / 0.16;
        const ease = u * u * (3 - 2 * u);
        this.scratchPos.lerpVectors(srcAbove, dstAbove, ease);
        this.scratchPos.y += Math.sin(u * Math.PI) * 0.022;
        rotZ = THREE.MathUtils.lerp(-0.32, -0.18, ease);
        rotY = THREE.MathUtils.lerp(isToCup ? -0.15 : 0.22, isToCup ? 0.12 : -0.18, ease);
        this.setScoopBeanCount(visualScoopCap);
      } else if (t < 0.84) {
        const u = (t - 0.54) / 0.3;
        const tilt = Math.sin(u * Math.PI);
        this.scratchPos.copy(dstAbove);
        this.scratchPos.y += Math.sin(elapsed * 15) * 0.0022;
        if (isToCup) {
          // Pour right into dosing cup: negative rotZ lifts handle UP and tips bowl forward/right
          rotZ = -0.18 - 0.84 * tilt;
        } else {
          // Pour back into canister: roll around handle axis (rotX) so handle stays high above the rim
          rotX = 0.96 * tilt;
          rotZ = -0.28;
        }
        rotY = isToCup ? 0.12 : -0.18;

        const remainingFrac = Math.max(0, 1 - u * 1.12);
        this.setScoopBeanCount(Math.round(visualScoopCap * remainingFrac));

        tr.spawnAccum += dt * (tr.totalBeans / (tr.duration * 0.3));
        const emitCount = Math.floor(tr.spawnAccum);
        if (emitCount > 0) {
          tr.spawnAccum -= emitCount;
          this.scratchLip.set(
            this.scratchPos.x + (isToCup ? 0.012 : 0),
            this.scratchPos.y - 0.008,
            this.scratchPos.z + (isToCup ? 0 : 0.01),
          );
          const floorY = isToCup
            ? BaristaStation.SCALE_POS.y + 0.028 + (visibleCupBeans / this.maxCupBeans) * 0.032
            : BaristaStation.CANISTER_POS.y + 0.072;
          this.spawnFallingBeans(this.scratchLip, floorY, Math.min(3, emitCount));
        }

        if (isToCup) {
          const targetDone = Math.round(u * tr.totalBeans);
          const delta = targetDone - tr.transferredSoFar;
          if (delta > 0) {
            tr.transferredSoFar += delta;
            tr.onDeltaBeans(delta);
          }
        }
      } else {
        const u = (t - 0.84) / 0.16;
        const ease = u * u * (3 - 2 * u);
        this.scratchPos.lerpVectors(dstAbove, this.scoopRestPos, ease);
        rotZ = THREE.MathUtils.lerp(-0.18, -0.24, ease);
        rotY = THREE.MathUtils.lerp(isToCup ? 0.12 : -0.18, -0.32, ease);
        this.setScoopBeanCount(0);
      }

      this.scoopGroup.position.copy(this.scratchPos);
      this.scoopGroup.rotation.set(rotX, rotY, rotZ);

      if (t >= 1) {
        if (isToCup && tr.transferredSoFar < tr.totalBeans) {
          tr.onDeltaBeans(tr.totalBeans - tr.transferredSoFar);
        }
        const cb = tr.onDone;
        this.activeTransfer = null;
        this.setScoopBeanCount(0);
        cb?.();
      }
    } else if (this.scoopGroup.visible) {
      this.scoopGroup.position.lerp(this.scoopRestPos, Math.min(1, dt * 8));
      this.scoopGroup.rotation.x += (0 - this.scoopGroup.rotation.x) * Math.min(1, dt * 8);
      this.scoopGroup.rotation.z += (-0.24 - this.scoopGroup.rotation.z) * Math.min(1, dt * 8);
      this.scoopGroup.rotation.y += (-0.32 - this.scoopGroup.rotation.y) * Math.min(1, dt * 8);
      this.setScoopBeanCount(0);
    }

    // 4. Falling beans physics (scoop -> cup, scoop -> canister, and cup -> grinder hopper)
    let activeBeanCount = 0;
    for (let i = 0; i < this.fallingBeans.length; i++) {
      const b = this.fallingBeans[i];
      if (!b.active) continue;
      b.vel.y -= 1.45 * dt;
      b.pos.addScaledVector(b.vel, dt);
      b.rot.x += b.rotVel.x * dt;
      b.rot.y += b.rotVel.y * dt;
      b.rot.z += b.rotVel.z * dt;
      if (b.pos.y <= b.floorY) {
        b.active = false;
        continue;
      }
      this.scratchQuat.setFromEuler(b.rot);
      this.scratchVecA.set(0.94, 0.94, 0.94);
      this.scratchMat4.compose(b.pos, this.scratchQuat, this.scratchVecA);
      this.fallingBeansMesh.setMatrixAt(activeBeanCount++, this.scratchMat4);
    }
    for (let i = activeBeanCount; i < this.lastActiveFallingBeans; i++) {
      this.fallingBeansMesh.setMatrixAt(i, this.zeroMatrix);
    }
    if (activeBeanCount > 0 || this.lastActiveFallingBeans > 0) {
      this.fallingBeansMesh.instanceMatrix.needsUpdate = true;
    }
    this.fallingBeansMesh.visible = activeBeanCount > 0;
    this.hadFallingBeans = activeBeanCount > 0;
    this.lastActiveFallingBeans = activeBeanCount;

    // 5. Physical 3D rotating grind collar synced to prep.grindSetting (1.0 -> 7.0)
    const targetCollarAngle = -((prep.grindSetting - 1) / 8) * Math.PI * 2;
    this.grindCollarMesh.rotation.y += (targetCollarAngle - this.grindCollarMesh.rotation.y) * Math.min(1, dt * 12);

    // Hopper beans stay cleanly above the burr throat, progressively disappear via zero-scale as grindProgress advances,
    // and subtly hop/jitter while grinding instead of sinking into the collar or spinning like a turntable.
    if (!this.activePour) {
      this.hopperBeans.position.y = 0;
      this.hopperBeans.rotation.y = 0;
      if (phase === 'dose') {
        this.setHopperBeanCount(0);
      } else if (phase === 'grind' && grindProgress < 0.96 && prep.doseGrams > 0.2) {
        const remaining = Math.max(
          0,
          Math.min(this.maxHopperBeans, Math.round(this.maxHopperBeans * (1 - grindProgress))),
        );
        if (grinding && remaining > 0) {
          for (let i = 0; i < remaining; i++) {
            const base = this.hopperBeanBase[i];
            const hop = Math.abs(Math.sin(elapsed * 28.0 + i * 2.37)) * 0.0026;
            const jx = Math.sin(elapsed * 33.0 + i * 1.9) * 0.00055;
            const jz = Math.cos(elapsed * 31.0 + i * 2.7) * 0.00055;
            this.scratchPos.set(base.pos.x + jx, base.pos.y + hop, base.pos.z + jz);
            this.scratchEuler.set(
              base.rot.x + Math.sin(elapsed * 24.0 + i) * 0.16,
              base.rot.y + Math.cos(elapsed * 19.0 + i * 1.3) * 0.14,
              base.rot.z + Math.sin(elapsed * 22.0 + i * 0.7) * 0.16,
            );
            this.scratchQuat.setFromEuler(this.scratchEuler);
            this.scratchVecA.setScalar(base.scale);
            this.scratchMat4.compose(this.scratchPos, this.scratchQuat, this.scratchVecA);
            this.hopperBeans.setMatrixAt(i, this.scratchMat4);
          }
          for (let i = remaining; i < this.maxHopperBeans; i++) {
            this.hopperBeans.setMatrixAt(i, this.zeroMatrix);
          }
          this.hopperBeans.instanceMatrix.needsUpdate = true;
          this.hopperBeans.visible = true;
          this.activeHopperBeans = remaining;
          this.hopperWasJittering = true;
        } else {
          this.setHopperBeanCount(remaining);
        }
      } else {
        this.setHopperBeanCount(0);
      }
    }

    // Subtle motorized burr vibration while grinding
    if (grinding && phase === 'grind') {
      this.grinderHead.position.x = Math.sin(elapsed * 95) * 0.00045;
      this.grinderHead.position.z = Math.cos(elapsed * 110) * 0.00045;
    } else {
      this.grinderHead.position.x = 0;
      this.grinderHead.position.z = 0;
    }

    // 6. Tapered falling grounds ribbon + sparse organic clump particles from grinder chute into basket
    const showCascade = grinding && phase === 'grind' && grindProgress < 1;
    if (showCascade) {
      this.groundsRibbonMesh.visible = true;
      const scrollY = (elapsed * 4.4) % 1;
      this.groundsRibbonColorTex.offset.y = scrollY;
      this.groundsRibbonAlphaTex.offset.y = scrollY;

      const ribbonPos = this.groundsRibbonGeo.getAttribute('position') as THREE.BufferAttribute;
      const arr = ribbonPos.array as Float32Array;
      for (let i = 0; i < arr.length; i += 3) {
        const bx = this.groundsRibbonBasePos[i];
        const by = this.groundsRibbonBasePos[i + 1];
        const bz = this.groundsRibbonBasePos[i + 2];
        // Normalized fall distance: 0 at chute mouth (top), 1 at basket (bottom)
        const fallFrac = THREE.MathUtils.clamp((0.021 - by) / 0.042, 0, 1);
        const wave = Math.sin(fallFrac * 11.0 - elapsed * 26.0 + bx * 180.0);
        const flutter = 1.0 + wave * 0.14 * fallFrac;
        const swayX = Math.sin(elapsed * 19.0 - fallFrac * 5.0) * 0.0012 * fallFrac;
        const swayZ = Math.cos(elapsed * 16.0 - fallFrac * 4.2) * 0.0009 * fallFrac;
        arr[i] = bx * flutter + swayX;
        arr[i + 1] = by;
        arr[i + 2] = bz * flutter + swayZ;
      }
      ribbonPos.needsUpdate = true;

      this.fallingGroundsMesh.visible = true;
      for (let i = 0; i < this.fallingGrounds.length; i++) {
        const g = this.fallingGrounds[i];
        g.y -= g.vy * dt;
        if (g.y < 0.044) {
          g.y = 0.082 + Math.random() * 0.006;
          g.x = (Math.random() - 0.5) * 0.008;
          g.z = 0.091 + (Math.random() - 0.5) * 0.008;
        }
        const fall = Math.max(0, 0.086 - g.y);
        this.scratchPos.set(g.x * (1 + fall * 10), g.y, g.z + fall * 0.24);
        this.scratchEuler.set(elapsed * 4 + i, i * 1.3, elapsed * 3);
        this.scratchQuat.setFromEuler(this.scratchEuler);
        this.scratchVecA.setScalar(g.scale);
        this.scratchMat4.compose(this.scratchPos, this.scratchQuat, this.scratchVecA);
        this.fallingGroundsMesh.setMatrixAt(i, this.scratchMat4);
      }
      this.fallingGroundsMesh.instanceMatrix.needsUpdate = true;
      this.hadFallingGrounds = true;
    } else if (this.hadFallingGrounds) {
      this.groundsRibbonMesh.visible = false;
      for (let i = 0; i < this.fallingGrounds.length; i++) {
        this.fallingGroundsMesh.setMatrixAt(i, this.zeroMatrix);
      }
      this.fallingGroundsMesh.instanceMatrix.needsUpdate = true;
      this.fallingGroundsMesh.visible = false;
      this.hadFallingGrounds = false;
    }
  }

  hasActiveMotion(): boolean {
    return (
      this.activeTransfer !== null ||
      this.activePour !== null ||
      this.hadFallingBeans ||
      this.hadFallingGrounds
    );
  }

  /**
   * Returns true ONLY when a shadow-casting hero prop (dosing cup or scoop) is actively moving.
   * Excludes stationary falling grounds ribbon / particle cascades.
   */
  hasShadowCasterMotion(): boolean {
    return this.activeTransfer !== null || this.activePour !== null;
  }

  /**
   * Cleanly cancels any in-flight scoop/pour animation and transient falling particles
   * so debug state transitions never leak active animations into subsequent states.
   */
  resetTransientAnimations(): void {
    this.activeTransfer = null;
    this.activePour = null;

    this.dosingCupGroup.position.copy(this.cupRestPos);
    this.dosingCupGroup.rotation.set(0, 0, 0);
    this.cupContactShadow.visible = true;
    this.cupContactShadow.scale.setScalar(1);

    this.scoopGroup.position.copy(this.scoopRestPos);
    this.scoopGroup.rotation.set(0, -0.32, -0.18);
    this.setScoopBeanCount(0);

    for (let i = 0; i < this.fallingBeans.length; i++) {
      this.fallingBeans[i].active = false;
    }
    if (this.lastActiveFallingBeans > 0) {
      for (let i = 0; i < this.lastActiveFallingBeans; i++) {
        this.fallingBeansMesh.setMatrixAt(i, this.zeroMatrix);
      }
      this.fallingBeansMesh.instanceMatrix.needsUpdate = true;
      this.lastActiveFallingBeans = 0;
    }
    this.fallingBeansMesh.visible = false;
    this.hadFallingBeans = false;

    this.groundsRibbonMesh.visible = false;
    if (this.hadFallingGrounds) {
      for (let i = 0; i < this.fallingGrounds.length; i++) {
        this.fallingGroundsMesh.setMatrixAt(i, this.zeroMatrix);
      }
      this.fallingGroundsMesh.instanceMatrix.needsUpdate = true;
      this.hadFallingGrounds = false;
    }
    this.fallingGroundsMesh.visible = false;

    this.grinderHead.position.x = 0;
    this.grinderHead.position.z = 0;
    this.hopperBeans.position.y = 0;
    this.hopperBeans.rotation.y = 0;
  }
}
