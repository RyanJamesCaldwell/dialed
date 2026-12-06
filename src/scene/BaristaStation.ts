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
  createSmokedGlassMaterial,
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

  // Airtight canister, packed beans & lid
  private canisterLid = new THREE.Group();
  private lidOpenProgress = 1;
  private jarBeans!: THREE.InstancedMesh;
  private jarCoreMesh!: THREE.Mesh;
  private maxJarBeans = 340;

  // Dosing cup beans (instanced, up to 170 beans -> ~22g)
  private cupBeans!: THREE.InstancedMesh;
  private maxCupBeans = 170;

  // Scoop + visible beans riding inside scoop bowl + falling beans
  private scoopGroup = new THREE.Group();
  private scoopBeans!: THREE.InstancedMesh;
  private maxScoopBeans = 26;
  private fallingBeansMesh!: THREE.InstancedMesh;
  private fallingBeans: FallingBean[] = [];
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

  // Grinder rotating collar + vibrating head + falling grounds cascade
  private grinderHead = new THREE.Group();
  private grindCollarMesh!: THREE.Mesh;
  private hopperBeans!: THREE.InstancedMesh;
  private fallingGroundsMesh!: THREE.InstancedMesh;
  private fallingGrounds: FallingGround[] = [];
  private dummy = new THREE.Object3D();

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
    const smokedGlass = createSmokedGlassMaterial();
    const chrome = createChromeMaterial();
    const contactShadowMat = createContactShadowMaterial();
    const canister = new THREE.Group();
    canister.position.copy(BaristaStation.CANISTER_POS);

    // Grounded contact shadow under canister on walnut bar
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(0.118, 0.118), contactShadowMat);
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.0005;
    canister.add(shadow);

    // Matte black base plinth
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.0442, 0.0452, 0.016, 44), matteBlack);
    base.position.y = 0.008;
    base.castShadow = true;
    base.receiveShadow = true;
    canister.add(base);

    // Smoked glass cylindrical body
    const glassWall = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0435, 0.0435, 0.095, 44, 1, true),
      smokedGlass,
    );
    glassWall.position.y = 0.063;
    canister.add(glassWall);

    // Upper stainless sealing rim
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.0435, 0.0018, 12, 48), chrome);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 0.111;
    canister.add(rim);

    // Recessed dark core deep inside the center of the bean pile (never pokes through outer beans or top!)
    this.jarCoreMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.025, 0.027, 0.046, 24),
      new THREE.MeshStandardMaterial({
        color: 0x160a04,
        roughness: 0.94,
        metalness: 0.0,
        envMapIntensity: 0.15,
      }),
    );
    this.jarCoreMesh.position.y = 0.036;
    canister.add(this.jarCoreMesh);

    // 340 tightly packed, settled 3D roasted coffee beans sorted bottom-to-top
    // with dense perimeter packing against the glass wall so you see solid beans from every angle
    const placements: Array<{ y: number; matrix: THREE.Matrix4 }> = [];
    const beansPerLayer = 30;
    const layers = Math.ceil(this.maxJarBeans / beansPerLayer);
    let idx = 0;
    for (let layer = 0; layer < layers && idx < this.maxJarBeans; layer++) {
      for (let k = 0; k < beansPerLayer && idx < this.maxJarBeans; k++) {
        // First 18 beans per layer pack tightly around the visible glass perimeter; remaining 12 fill interior
        const isPerimeter = k < 18;
        const r = isPerimeter
          ? 0.0315 + ((idx * 17) % 5) * 0.0014
          : Math.sqrt(((k - 18) + 0.5) / 12) * 0.0295;
        const ang = isPerimeter
          ? (k / 18) * Math.PI * 2 + layer * 0.35
          : k * 2.3999632 + layer * 1.17;
        const dome = (1 - (r / 0.039) * (r / 0.039)) * 0.0045;
        const jitterY = Math.sin(idx * 3.7) * 0.0012;
        const y = 0.019 + layer * 0.0052 + dome + jitterY;

        this.dummy.position.set(Math.cos(ang) * r, y, Math.sin(ang) * r);
        this.dummy.rotation.set(
          Math.sin(idx * 2.3) * 0.6,
          (idx * 1.618) % (Math.PI * 2),
          Math.cos(idx * 1.9) * 0.55,
        );
        const s = 1.02 + ((idx * 37) % 10) * 0.02;
        this.dummy.scale.setScalar(s);
        this.dummy.updateMatrix();
        placements.push({ y, matrix: this.dummy.matrix.clone() });
        idx++;
      }
    }
    placements.sort((a, b) => a.y - b.y);

    this.jarBeans = new THREE.InstancedMesh(this.beanGeo, this.beanMat, this.maxJarBeans);
    this.jarBeans.castShadow = false;
    this.jarBeans.receiveShadow = true;
    for (let i = 0; i < placements.length; i++) {
      this.jarBeans.setMatrixAt(i, placements[i].matrix);
    }
    this.jarBeans.instanceMatrix.needsUpdate = true;
    canister.add(this.jarBeans);

    // Fellow Atmos-style matte-black vacuum twist lid (with recessed steel vacuum seal dot)
    const lidBody = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.0445, 0.022, 44), matteBlack);
    lidBody.castShadow = true;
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
      this.scoopBeans.setMatrixAt(i, this.dummy.matrix);
    }
    this.scoopBeans.count = 0;
    this.scoopBeans.instanceMatrix.needsUpdate = true;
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
      this.dummy.position.set(0, -10, 0);
      this.dummy.scale.setScalar(0.0001);
      this.dummy.updateMatrix();
      this.fallingBeansMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.fallingBeansMesh.instanceMatrix.needsUpdate = true;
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

    // Sleek beveled Acaia-style digital prep scale
    const body = new THREE.Mesh(new RoundedBoxGeometry(0.098, 0.014, 0.098, 3, 0.0028), scaleMat);
    body.position.y = 0.007;
    body.castShadow = true;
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

    // Contact shadow under ceramic dosing cup on scale pad
    const cShadow = new THREE.Mesh(new THREE.PlaneGeometry(0.056, 0.056), cupShadow);
    cShadow.rotation.x = -Math.PI / 2;
    cShadow.position.y = 0.016;
    scaleGroup.add(cShadow);

    // Matte stoneware ceramic dosing cup sitting on the scale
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
    dosingCup.position.y = 0.0158;
    dosingCup.castShadow = true;
    dosingCup.receiveShadow = true;
    scaleGroup.add(dosingCup);

    // Precomputed densely settled pile of up to 170 whole roasted coffee beans inside the dosing cup
    const cupPlacements: Array<{ y: number; matrix: THREE.Matrix4 }> = [];
    const perLayer = 15;
    const layers = Math.ceil(this.maxCupBeans / perLayer);
    let idx = 0;
    for (let layer = 0; layer < layers && idx < this.maxCupBeans; layer++) {
      const layerMaxR = Math.min(0.0235, 0.0175 + layer * 0.00065);
      for (let k = 0; k < perLayer && idx < this.maxCupBeans; k++) {
        const u = (k + 0.5) / perLayer;
        const r = Math.sqrt(u) * layerMaxR;
        const ang = k * 2.3999632 + layer * 1.25;
        const dome = (1 - (r / (layerMaxR + 0.001)) ** 2) * 0.0032;
        const y = layer * 0.0031 + dome + Math.sin(idx * 2.9) * 0.0008;

        this.dummy.position.set(Math.cos(ang) * r, y, Math.sin(ang) * r);
        this.dummy.rotation.set(
          Math.sin(idx * 1.9) * 0.52,
          (idx * 1.45) % (Math.PI * 2),
          Math.cos(idx * 2.7) * 0.48,
        );
        this.dummy.scale.setScalar(0.92 + ((idx * 29) % 10) * 0.016);
        this.dummy.updateMatrix();
        cupPlacements.push({ y, matrix: this.dummy.matrix.clone() });
        idx++;
      }
    }
    cupPlacements.sort((a, b) => a.y - b.y);

    this.cupBeans = new THREE.InstancedMesh(this.beanGeo, this.beanMat, this.maxCupBeans);
    this.cupBeans.position.y = 0.0232;
    this.cupBeans.receiveShadow = true;
    for (let i = 0; i < cupPlacements.length; i++) {
      this.cupBeans.setMatrixAt(i, cupPlacements[i].matrix);
    }
    this.cupBeans.count = 0;
    this.cupBeans.instanceMatrix.needsUpdate = true;
    scaleGroup.add(this.cupBeans);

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

    // Beveled walnut & matte-black pedestal base extending forward to cradle the portafilter fork
    const basePlinth = new THREE.Mesh(new RoundedBoxGeometry(0.102, 0.016, 0.16, 3, 0.003), matteBlack);
    basePlinth.position.set(0, 0.009, 0.03);
    basePlinth.castShadow = true;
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
    motorBody.castShadow = true;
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

    // Single-dose stainless hopper funnel
    const funnelPts = [
      new THREE.Vector2(0.028, 0.158),
      new THREE.Vector2(0.042, 0.184),
      new THREE.Vector2(0.044, 0.186),
      new THREE.Vector2(0.041, 0.186),
      new THREE.Vector2(0.025, 0.158),
    ];
    const hopper = new THREE.Mesh(new THREE.LatheGeometry(funnelPts, 40), spoutSteel);
    hopper.castShadow = true;
    bodyTilt.add(hopper);

    // Whole beans visible inside the single-dose hopper waiting to be ground
    this.hopperBeans = new THREE.InstancedMesh(this.beanGeo, this.beanMat, 28);
    for (let i = 0; i < 28; i++) {
      const a = (i / 28) * Math.PI * 2 * 2.5;
      const r = Math.sqrt((i + 1) / 28) * 0.024;
      this.dummy.position.set(Math.cos(a) * r, 0.166 + (i % 4) * 0.0035, Math.sin(a) * r);
      this.dummy.rotation.set(i * 0.8, i * 1.1, i * 0.6);
      this.dummy.scale.setScalar(0.9);
      this.dummy.updateMatrix();
      this.hopperBeans.setMatrixAt(i, this.dummy.matrix);
    }
    this.hopperBeans.instanceMatrix.needsUpdate = true;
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

    // 90 falling fine espresso ground particles cascading out of the chute into the portafilter basket
    const groundGeo = new THREE.DodecahedronGeometry(0.00085, 0);
    const groundMat = new THREE.MeshStandardMaterial({
      color: 0x261207,
      roughness: 0.94,
      metalness: 0.0,
    });
    this.fallingGroundsMesh = new THREE.InstancedMesh(groundGeo, groundMat, 90);
    this.fallingGroundsMesh.frustumCulled = false;
    for (let i = 0; i < 90; i++) {
      this.fallingGrounds.push({
        x: (Math.random() - 0.5) * 0.011,
        y: 0.088 - Math.random() * 0.06,
        z: 0.095 + (Math.random() - 0.5) * 0.011,
        vy: 0.22 + Math.random() * 0.18,
        scale: 0.6 + Math.random() * 0.85,
      });
      this.dummy.position.set(0, -10, 0);
      this.dummy.scale.setScalar(0.0001);
      this.dummy.updateMatrix();
      this.fallingGroundsMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.fallingGroundsMesh.instanceMatrix.needsUpdate = true;
    grinder.add(this.fallingGroundsMesh);

    this.group.add(grinder);
  }

  private renderPrepScale(weightGrams: number): void {
    const rounded = Math.round(weightGrams * 10) / 10;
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
    ctx.fillStyle = Math.abs(rounded - 18.0) <= 0.25 ? '#88d493' : '#fff3e2';
    ctx.textAlign = 'right';
    ctx.fillText(text, 242, 34);

    this.prepScaleTex.needsUpdate = true;
  }

  isTransferring(): boolean {
    return this.activeTransfer !== null;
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
      duration: beanCount <= 4 ? 0.56 : 0.88,
      totalBeans: beanCount,
      transferredSoFar: 0,
      spawnAccum: 0,
      onDeltaBeans,
      onDone,
    };
    return true;
  }

  private spawnFallingBeans(origin: THREE.Vector3, floorY: number, count: number): void {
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
          (Math.random() - 0.5) * 0.032,
          -0.06 - Math.random() * 0.05,
          (Math.random() - 0.5) * 0.032,
        );
        b.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
        b.rotVel.set(
          (Math.random() - 0.5) * 12,
          (Math.random() - 0.5) * 12,
          (Math.random() - 0.5) * 12,
        );
        b.floorY = floorY;
        spawned++;
      }
    }
  }

  triggerSingleBean(toCup: boolean): void {
    if (toCup) {
      const cupTopY = BaristaStation.SCALE_POS.y + 0.03 + (this.lastCupBeanCount / this.maxCupBeans) * 0.03;
      this.spawnFallingBeans(
        new THREE.Vector3(BaristaStation.SCALE_POS.x - 0.008, BaristaStation.SCALE_POS.y + 0.095, BaristaStation.SCALE_POS.z),
        cupTopY,
        1,
      );
    } else {
      const jarTopY = BaristaStation.CANISTER_POS.y + 0.072;
      this.spawnFallingBeans(
        new THREE.Vector3(BaristaStation.CANISTER_POS.x + 0.008, BaristaStation.CANISTER_POS.y + 0.135, BaristaStation.CANISTER_POS.z),
        jarTopY,
        1,
      );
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

    // 2. Canister & dosing cup bean counts stay physically conserved
    const visibleCupBeans = phase === 'dose' ? Math.max(0, Math.min(this.maxCupBeans, cupBeanCount)) : 0;
    this.cupBeans.count = visibleCupBeans;

    const removedFromJar = Math.min(180, cupBeanCount);
    this.jarBeans.count = Math.max(140, this.maxJarBeans - removedFromJar);
    const jarFillRatio = this.jarBeans.count / this.maxJarBeans;
    this.jarCoreMesh.scale.y = Math.max(0.42, jarFillRatio * 0.96);
    this.jarCoreMesh.position.y = 0.016 + 0.032 * this.jarCoreMesh.scale.y;

    // Realistic slight digital scale settle
    const targetWeight = phase === 'dose' ? prep.doseGrams : 0;
    this.displayedScaleWeight += (targetWeight - this.displayedScaleWeight) * Math.min(1, dt * 14);
    if (Math.abs(targetWeight - this.displayedScaleWeight) < 0.02) {
      this.displayedScaleWeight = targetWeight;
    }
    this.renderPrepScale(this.displayedScaleWeight);

    // 3. Discrete two-way coffee scoop animation (canister <-> dosing cup)
    const restPos = new THREE.Vector3(
      BaristaStation.CANISTER_POS.x + 0.044,
      BaristaStation.CANISTER_POS.y + 0.116,
      BaristaStation.CANISTER_POS.z + 0.036,
    );
    const canisterDipPos = new THREE.Vector3(
      BaristaStation.CANISTER_POS.x + 0.004,
      BaristaStation.CANISTER_POS.y + 0.078,
      BaristaStation.CANISTER_POS.z + 0.004,
    );
    const canisterAbovePos = new THREE.Vector3(
      BaristaStation.CANISTER_POS.x + 0.006,
      BaristaStation.CANISTER_POS.y + 0.142,
      BaristaStation.CANISTER_POS.z + 0.006,
    );
    const cupDipPos = new THREE.Vector3(
      BaristaStation.SCALE_POS.x - 0.004,
      BaristaStation.SCALE_POS.y + 0.056,
      BaristaStation.SCALE_POS.z,
    );
    const cupAbovePos = new THREE.Vector3(
      BaristaStation.SCALE_POS.x - 0.012,
      BaristaStation.SCALE_POS.y + 0.118,
      BaristaStation.SCALE_POS.z,
    );

    this.scoopGroup.visible = phase === 'dose';
    if (this.activeTransfer && phase === 'dose') {
      const tr = this.activeTransfer;
      tr.elapsed += dt;
      const t = Math.min(1, tr.elapsed / tr.duration);
      const isToCup = tr.direction === 'to_cup';
      const srcDip = isToCup ? canisterDipPos : cupDipPos;
      const srcAbove = isToCup ? canisterAbovePos : cupAbovePos;
      const dstAbove = isToCup ? cupAbovePos : canisterAbovePos;

      const pos = new THREE.Vector3();
      let rotZ = -0.18;
      let rotY = -0.32;
      const visualScoopCap = Math.min(this.maxScoopBeans, Math.max(4, Math.round(tr.totalBeans * 0.5)));

      if (t < 0.26) {
        const u = t / 0.26;
        const ease = u * u * (3 - 2 * u);
        pos.lerpVectors(restPos, srcDip, ease);
        rotZ = THREE.MathUtils.lerp(-0.18, isToCup ? 0.34 : 0.24, ease);
        rotY = THREE.MathUtils.lerp(-0.32, isToCup ? -0.15 : 0.25, ease);
        this.scoopBeans.count = u > 0.55 ? Math.round(((u - 0.55) / 0.45) * visualScoopCap) : 0;

        if (!isToCup && u > 0.65 && tr.transferredSoFar === 0) {
          tr.transferredSoFar = tr.totalBeans;
          tr.onDeltaBeans(-tr.totalBeans);
        }
      } else if (t < 0.58) {
        const u = (t - 0.26) / 0.32;
        const ease = u * u * (3 - 2 * u);
        pos.lerpVectors(srcAbove, dstAbove, ease);
        pos.y += Math.sin(u * Math.PI) * 0.022;
        if (u < 0.25) {
          pos.lerpVectors(srcDip, pos, u / 0.25);
        }
        rotZ = THREE.MathUtils.lerp(0.15, -0.05, ease);
        rotY = THREE.MathUtils.lerp(isToCup ? -0.15 : 0.25, isToCup ? 0.12 : -0.18, ease);
        this.scoopBeans.count = visualScoopCap;
      } else if (t < 0.84) {
        const u = (t - 0.58) / 0.26;
        const tilt = Math.sin(u * Math.PI);
        pos.copy(dstAbove);
        pos.y += Math.sin(elapsed * 22) * 0.0018;
        rotZ = isToCup ? -0.92 * tilt : 0.88 * tilt;
        rotY = isToCup ? 0.12 : -0.18;

        const remainingFrac = Math.max(0, 1 - u * 1.15);
        this.scoopBeans.count = Math.round(visualScoopCap * remainingFrac);

        tr.spawnAccum += dt * (tr.totalBeans / (tr.duration * 0.26));
        const emitCount = Math.floor(tr.spawnAccum);
        if (emitCount > 0) {
          tr.spawnAccum -= emitCount;
          const lipOrigin = pos.clone().add(new THREE.Vector3(isToCup ? 0.012 : -0.012, -0.008, 0));
          const floorY = isToCup
            ? BaristaStation.SCALE_POS.y + 0.028 + (visibleCupBeans / this.maxCupBeans) * 0.032
            : BaristaStation.CANISTER_POS.y + 0.072;
          this.spawnFallingBeans(lipOrigin, floorY, Math.min(4, emitCount));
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
        pos.lerpVectors(dstAbove, restPos, ease);
        rotZ = THREE.MathUtils.lerp(0, -0.18, ease);
        rotY = THREE.MathUtils.lerp(isToCup ? 0.12 : -0.18, -0.32, ease);
        this.scoopBeans.count = 0;
      }

      this.scoopGroup.position.copy(pos);
      this.scoopGroup.rotation.set(0, rotY, rotZ);

      if (t >= 1) {
        if (isToCup && tr.transferredSoFar < tr.totalBeans) {
          tr.onDeltaBeans(tr.totalBeans - tr.transferredSoFar);
        }
        const cb = tr.onDone;
        this.activeTransfer = null;
        this.scoopBeans.count = 0;
        cb?.();
      }
    } else if (this.scoopGroup.visible) {
      this.scoopGroup.position.lerp(restPos, Math.min(1, dt * 8));
      this.scoopGroup.rotation.z += (-0.18 - this.scoopGroup.rotation.z) * Math.min(1, dt * 8);
      this.scoopGroup.rotation.y += (-0.32 - this.scoopGroup.rotation.y) * Math.min(1, dt * 8);
      this.scoopBeans.count = 0;
    }

    // 4. Falling beans physics (both directions: scoop -> cup and scoop -> canister)
    let activeBeanCount = 0;
    for (let i = 0; i < this.fallingBeans.length; i++) {
      const b = this.fallingBeans[i];
      if (!b.active) continue;
      b.vel.y -= 2.8 * dt;
      b.pos.addScaledVector(b.vel, dt);
      b.rot.x += b.rotVel.x * dt;
      b.rot.y += b.rotVel.y * dt;
      b.rot.z += b.rotVel.z * dt;
      if (b.pos.y <= b.floorY) {
        b.active = false;
        continue;
      }
      this.dummy.position.copy(b.pos);
      this.dummy.rotation.copy(b.rot);
      this.dummy.scale.setScalar(0.94);
      this.dummy.updateMatrix();
      this.fallingBeansMesh.setMatrixAt(activeBeanCount++, this.dummy.matrix);
    }
    if (activeBeanCount > 0) {
      this.fallingBeansMesh.count = activeBeanCount;
      this.fallingBeansMesh.visible = true;
      this.fallingBeansMesh.instanceMatrix.needsUpdate = true;
      this.hadFallingBeans = true;
    } else if (this.hadFallingBeans) {
      this.fallingBeansMesh.count = 0;
      this.fallingBeansMesh.visible = false;
      this.hadFallingBeans = false;
    }

    // 5. Physical 3D rotating grind collar synced to prep.grindSetting (1.0 -> 7.0)
    const targetCollarAngle = -((prep.grindSetting - 1) / 8) * Math.PI * 2;
    this.grindCollarMesh.rotation.y += (targetCollarAngle - this.grindCollarMesh.rotation.y) * Math.min(1, dt * 12);

    // Hopper beans drop down as grindProgress advances from 0 -> 1
    this.hopperBeans.visible = phase === 'grind' && grindProgress < 0.96;
    if (this.hopperBeans.visible) {
      this.hopperBeans.position.y = -grindProgress * 0.022;
      this.hopperBeans.rotation.y = grinding ? elapsed * 6.0 : 0;
    }

    // Subtle motorized burr vibration while grinding
    if (grinding && phase === 'grind') {
      this.grinderHead.position.x = Math.sin(elapsed * 95) * 0.00045;
      this.grinderHead.position.z = Math.cos(elapsed * 110) * 0.00045;
    } else {
      this.grinderHead.position.x = 0;
      this.grinderHead.position.z = 0;
    }

    // 6. Falling espresso grounds cascade from grinder chute into portafilter basket
    const showCascade = grinding && phase === 'grind' && grindProgress < 1;
    if (showCascade) {
      this.fallingGroundsMesh.count = this.fallingGrounds.length;
      this.fallingGroundsMesh.visible = true;
      for (let i = 0; i < this.fallingGrounds.length; i++) {
        const g = this.fallingGrounds[i];
        g.y -= g.vy * dt;
        if (g.y < 0.028) {
          g.y = 0.088 + Math.random() * 0.008;
          g.x = (Math.random() - 0.5) * 0.009;
          g.z = 0.095 + (Math.random() - 0.5) * 0.009;
        }
        const spread = (0.096 - g.y) * 0.22;
        this.dummy.position.set(g.x * (1 + spread * 4), g.y, g.z + (0.096 - g.y) * 0.12);
        this.dummy.rotation.set(elapsed * 4 + i, i, 0);
        this.dummy.scale.setScalar(g.scale);
        this.dummy.updateMatrix();
        this.fallingGroundsMesh.setMatrixAt(i, this.dummy.matrix);
      }
      this.fallingGroundsMesh.instanceMatrix.needsUpdate = true;
      this.hadFallingGrounds = true;
    } else if (this.hadFallingGrounds) {
      this.fallingGroundsMesh.count = 0;
      this.fallingGroundsMesh.visible = false;
      this.hadFallingGrounds = false;
    }
  }

  hasActiveMotion(): boolean {
    return this.activeTransfer !== null || this.hadFallingBeans || this.hadFallingGrounds;
  }
}
