import * as THREE from 'three';
import {
  createAnodizedBlackMaterial,
  createBrushedSteelMaterial,
  createChromeMaterial,
  createMatteBlackBodyMaterial,
  createMatteCeramicMaterial,
  createRoastedBeanMaterial,
  createSmokedGlassMaterial,
  createWalnutMaterial,
} from './materials';
import type { GamePhase } from './PrepVisuals';
import type { PrepState } from '../sim/extraction';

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
}

interface FallingGround {
  x: number;
  y: number;
  z: number;
  vy: number;
  scale: number;
}

/**
 * Specialty barista prep bench sitting to the left of the espresso machine on the walnut bar:
 * 1. Airtight vacuum bean canister (Fellow Atmos-style) filled with 3D roasted beans + open lid
 * 2. Brushed stainless coffee scoop with animated scooping & pouring motion
 * 3. Digital prep scale (live LED) + matte ceramic dosing cup that fills with 3D whole beans
 * 4. Single-dose espresso grinder (Niche/DF64-style) with rotating numbered 3D collar & falling grounds chute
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

  // Airtight canister & lid
  private canisterLid = new THREE.Group();
  private lidOpenProgress = 1;

  // Dosing cup beans (instanced, up to 160 beans -> 20g)
  private cupBeans!: THREE.InstancedMesh;
  private cupBeanMatrices: THREE.Matrix4[] = [];
  private maxCupBeans = 160;

  // Falling beans (pour animation from scoop -> dosing cup)
  private fallingBeansMesh!: THREE.InstancedMesh;
  private fallingBeans: FallingBean[] = [];
  private scoopGroup = new THREE.Group();
  private scoopAnimPhase = 0; // 0 = resting at canister, >0 = pouring arc over cup
  private isScooping = false;

  // Prep scale live LED
  private prepScaleCanvas: HTMLCanvasElement;
  private prepScaleCtx: CanvasRenderingContext2D;
  private prepScaleTex: THREE.CanvasTexture;
  private lastScaleWeight = -1;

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
    this.updatePrepScale(0);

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
    const canister = new THREE.Group();
    canister.position.copy(BaristaStation.CANISTER_POS);

    // Matte black base plinth
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.045, 0.016, 40), matteBlack);
    base.position.y = 0.008;
    base.castShadow = true;
    base.receiveShadow = true;
    canister.add(base);

    // Smoked glass cylindrical body so the dark roasted beans inside are clearly visible
    const glassWall = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0435, 0.0435, 0.095, 40, 1, true),
      smokedGlass,
    );
    glassWall.position.y = 0.063;
    canister.add(glassWall);

    // Upper stainless sealing rim
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.0435, 0.0018, 12, 48), chrome);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 0.111;
    canister.add(rim);

    // 170 instanced 3D roasted coffee beans packed inside the airtight canister
    const count = 170;
    const jarBeans = new THREE.InstancedMesh(this.beanGeo, this.beanMat, count);
    jarBeans.castShadow = false;
    jarBeans.receiveShadow = true;
    for (let i = 0; i < count; i++) {
      const layer = Math.floor(i / 24);
      const t = (i % 24) / 24;
      const r = 0.006 + Math.sqrt(((i * 0.6180339) % 1)) * 0.032;
      const ang = t * Math.PI * 2 + layer * 0.9;
      const y = 0.02 + layer * 0.0098 + Math.sin(i * 1.7) * 0.0025;
      this.dummy.position.set(Math.cos(ang) * r, y, Math.sin(ang) * r);
      this.dummy.rotation.set(
        Math.sin(i * 2.3) * 1.4,
        (i * 1.1) % (Math.PI * 2),
        Math.cos(i * 1.9) * 1.2,
      );
      const s = 0.9 + ((i * 37) % 10) * 0.022;
      this.dummy.scale.setScalar(s);
      this.dummy.updateMatrix();
      jarBeans.setMatrixAt(i, this.dummy.matrix);
    }
    jarBeans.instanceMatrix.needsUpdate = true;
    canister.add(jarBeans);

    // Fellow Atmos-style matte-black vacuum twist lid (with recessed steel vacuum seal dot)
    const lidBody = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.0445, 0.022, 40), matteBlack);
    lidBody.castShadow = true;
    this.canisterLid.add(lidBody);

    // Silicone airtight gasket ring on underside of lid
    const gasket = new THREE.Mesh(
      new THREE.TorusGeometry(0.041, 0.0024, 10, 40),
      createAnodizedBlackMaterial(),
    );
    gasket.rotation.x = Math.PI / 2;
    gasket.position.y = -0.01;
    this.canisterLid.add(gasket);

    // Tiny brushed-steel vacuum indicator dot on top of lid
    const vacDot = new THREE.Mesh(new THREE.CylinderGeometry(0.0038, 0.0038, 0.0012, 16), chrome);
    vacDot.position.set(0.022, 0.0112, 0.0);
    this.canisterLid.add(vacDot);

    this.canisterLid.position.set(0, 0.122, 0);
    canister.add(this.canisterLid);

    this.group.add(canister);
  }

  private buildScoopAndFallingBeans(): void {
    const steel = createBrushedSteelMaterial({ tint: 0xd6d4d0, baseRoughness: 0.2 });
    const walnut = createWalnutMaterial();

    // Brushed steel hemispherical coffee scoop bowl
    const bowlGeo = new THREE.SphereGeometry(0.016, 24, 14, 0, Math.PI * 2, Math.PI * 0.45, Math.PI * 0.55);
    const bowl = new THREE.Mesh(bowlGeo, steel);
    bowl.material.side = THREE.DoubleSide;
    bowl.castShadow = true;
    this.scoopGroup.add(bowl);

    // Heaping cluster of 10 beans riding inside the scoop bowl
    const scoopBeans = new THREE.InstancedMesh(this.beanGeo, this.beanMat, 10);
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      const r = i < 3 ? 0.003 : 0.0085;
      this.dummy.position.set(Math.cos(a) * r, -0.003 + (i % 3) * 0.003, Math.sin(a) * r);
      this.dummy.rotation.set(i * 0.7, i * 1.3, i * 0.5);
      this.dummy.scale.setScalar(0.95);
      this.dummy.updateMatrix();
      scoopBeans.setMatrixAt(i, this.dummy.matrix);
    }
    scoopBeans.instanceMatrix.needsUpdate = true;
    this.scoopGroup.add(scoopBeans);

    // Slender stainless neck + turned walnut scoop handle
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.0022, 0.0026, 0.036, 12), steel);
    neck.rotation.z = Math.PI / 2;
    neck.position.set(-0.032, 0.001, 0);
    this.scoopGroup.add(neck);

    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.0046, 0.0056, 0.056, 16), walnut);
    handle.rotation.z = Math.PI / 2;
    handle.position.set(-0.075, 0.001, 0);
    handle.castShadow = true;
    this.scoopGroup.add(handle);

    this.scoopGroup.position.set(-0.33, 0.105, 0.025);
    this.group.add(this.scoopGroup);

    // 24 animated falling beans for the scoop -> dosing cup pour
    this.fallingBeansMesh = new THREE.InstancedMesh(this.beanGeo, this.beanMat, 24);
    this.fallingBeansMesh.frustumCulled = false;
    for (let i = 0; i < 24; i++) {
      this.fallingBeans.push({
        active: false,
        pos: new THREE.Vector3(0, -10, 0),
        vel: new THREE.Vector3(),
        rot: new THREE.Euler(),
        rotVel: new THREE.Vector3(),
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
    const scaleGroup = new THREE.Group();
    scaleGroup.position.copy(BaristaStation.SCALE_POS);

    // Sleek Acaia-style digital prep scale
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.098, 0.014, 0.098), scaleMat);
    body.position.y = 0.007;
    body.castShadow = true;
    body.receiveShadow = true;
    scaleGroup.add(body);

    const pad = new THREE.Mesh(
      new THREE.BoxGeometry(0.086, 0.0018, 0.086),
      new THREE.MeshStandardMaterial({ color: 0x0b0b0d, roughness: 0.94, metalness: 0.0 }),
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

    // Precomputed 3D pile of up to 160 whole roasted coffee beans inside the dosing cup
    this.cupBeans = new THREE.InstancedMesh(this.beanGeo, this.beanMat, this.maxCupBeans);
    this.cupBeans.position.y = 0.0225;
    this.cupBeans.receiveShadow = true;
    for (let i = 0; i < this.maxCupBeans; i++) {
      const layer = Math.floor(i / 14);
      const frac = (i % 14) / 14;
      const maxR = Math.min(0.022, 0.017 + layer * 0.0006);
      const r = Math.sqrt(((i * 0.6180339) % 1)) * maxR;
      const ang = frac * Math.PI * 2 + layer * 1.15;
      const y = layer * 0.0033 + Math.sin(i * 2.1) * 0.0012;
      this.dummy.position.set(Math.cos(ang) * r, y, Math.sin(ang) * r);
      this.dummy.rotation.set(
        Math.sin(i * 1.9) * 1.2,
        (i * 1.4) % (Math.PI * 2),
        Math.cos(i * 2.7) * 1.1,
      );
      this.dummy.scale.setScalar(0.92 + ((i * 29) % 10) * 0.018);
      this.dummy.updateMatrix();
      this.cupBeanMatrices.push(this.dummy.matrix.clone());
      // Start hidden
      this.dummy.scale.setScalar(0.0001);
      this.dummy.updateMatrix();
      this.cupBeans.setMatrixAt(i, this.dummy.matrix);
    }
    this.cupBeans.instanceMatrix.needsUpdate = true;
    scaleGroup.add(this.cupBeans);

    this.group.add(scaleGroup);
  }

  private buildSingleDoseGrinder(): void {
    const matteBlack = createMatteBlackBodyMaterial();
    const steel = createBrushedSteelMaterial({ tint: 0xcac8c4, baseRoughness: 0.22 });
    const chrome = createChromeMaterial();
    const walnut = createWalnutMaterial();

    const grinder = new THREE.Group();
    grinder.position.copy(BaristaStation.GRINDER_POS);

    // Walnut & matte-black pedestal base extending forward to cradle the portafilter fork
    const basePlinth = new THREE.Mesh(new THREE.BoxGeometry(0.102, 0.016, 0.16), matteBlack);
    basePlinth.position.set(0, 0.008, 0.03);
    basePlinth.castShadow = true;
    basePlinth.receiveShadow = true;
    grinder.add(basePlinth);

    const walnutTrim = new THREE.Mesh(new THREE.BoxGeometry(0.104, 0.006, 0.162), walnut);
    walnutTrim.position.set(0, 0.003, 0.03);
    grinder.add(walnutTrim);

    // Brushed stainless portafilter fork prongs at the front of the grinder base
    const forkBar = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.006, 0.012), steel);
    forkBar.position.set(0, 0.044, 0.056);
    grinder.add(forkBar);
    const prongGeo = new THREE.BoxGeometry(0.009, 0.005, 0.042);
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

    // Physical rotating 3D numbered knurled grind-adjustment collar!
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

    // Chrome top ring above the grind collar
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

    // Single-dose stainless hopper funnel + walnut cap at the top
    const funnelPts = [
      new THREE.Vector2(0.028, 0.158),
      new THREE.Vector2(0.042, 0.184),
      new THREE.Vector2(0.044, 0.186),
      new THREE.Vector2(0.041, 0.186),
      new THREE.Vector2(0.025, 0.158),
    ];
    const hopper = new THREE.Mesh(new THREE.LatheGeometry(funnelPts, 40), steel);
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

    // Angled stainless exit chute sloping cleanly DOWN-forward out of the grinder housing into the basket
    const chuteHousing = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.02, 0.028), matteBlack);
    chuteHousing.position.set(0, 0.104, 0.044);
    bodyTilt.add(chuteHousing);

    const chute = new THREE.Mesh(
      new THREE.CylinderGeometry(0.008, 0.0094, 0.04, 20, 1, true),
      steel,
    );
    chute.material.side = THREE.DoubleSide;
    chute.rotation.x = -0.62;
    chute.position.set(0, 0.091, 0.062);
    chute.castShadow = true;
    bodyTilt.add(chute);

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
        x: (Math.random() - 0.5) * 0.012,
        y: 0.088 - Math.random() * 0.06,
        z: 0.095 + (Math.random() - 0.5) * 0.012,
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

  updatePrepScale(weightGrams: number): void {
    const rounded = Math.round(weightGrams * 10) / 10;
    if (rounded === this.lastScaleWeight) return;
    this.lastScaleWeight = rounded;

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
    ctx.fillText(`${rounded.toFixed(1)}g`, 242, 34);

    this.prepScaleTex.needsUpdate = true;
  }

  /**
   * Triggers a scoop-and-pour burst of 3D roasted beans from the airtight canister into the dosing cup.
   */
  triggerBeanDrop(count = 4): void {
    let spawned = 0;
    for (const b of this.fallingBeans) {
      if (!b.active && spawned < count) {
        b.active = true;
        b.pos.set(
          BaristaStation.SCALE_POS.x + (Math.random() - 0.5) * 0.014,
          0.092 + Math.random() * 0.012,
          BaristaStation.SCALE_POS.z + (Math.random() - 0.5) * 0.014,
        );
        b.vel.set(
          (Math.random() - 0.5) * 0.04,
          -0.08 - Math.random() * 0.06,
          (Math.random() - 0.5) * 0.04,
        );
        b.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
        b.rotVel.set(
          (Math.random() - 0.5) * 14,
          (Math.random() - 0.5) * 14,
          (Math.random() - 0.5) * 14,
        );
        spawned++;
      }
    }
  }

  update(
    phase: GamePhase,
    prep: PrepState,
    scooping: boolean,
    grinding: boolean,
    grindProgress: number,
    dt: number,
    elapsed: number,
  ): void {
    this.isScooping = scooping;

    // 1. Airtight canister lid opens smoothly during dose, seals shut afterwards
    const targetLidOpen = phase === 'dose' ? 1 : 0;
    this.lidOpenProgress += (targetLidOpen - this.lidOpenProgress) * Math.min(1, dt * 6);
    this.canisterLid.position.set(
      -0.078 * this.lidOpenProgress,
      0.122 - 0.111 * this.lidOpenProgress,
      -0.03 * this.lidOpenProgress,
    );
    this.canisterLid.rotation.z = 0.22 * this.lidOpenProgress;

    // 2. Dosing cup beans: show beans proportional to weighed doseGrams during 'dose'
    //    (once grinding starts, beans transfer into grinder hopper!)
    const beansInCup = phase === 'dose' ? Math.min(this.maxCupBeans, Math.round(prep.doseGrams * 7.8)) : 0;
    for (let i = 0; i < this.maxCupBeans; i++) {
      if (i < beansInCup) {
        this.cupBeans.setMatrixAt(i, this.cupBeanMatrices[i]);
      } else {
        this.dummy.position.set(0, -10, 0);
        this.dummy.scale.setScalar(0.0001);
        this.dummy.updateMatrix();
        this.cupBeans.setMatrixAt(i, this.dummy.matrix);
      }
    }
    this.cupBeans.instanceMatrix.needsUpdate = true;
    this.updatePrepScale(phase === 'dose' ? prep.doseGrams : 0);

    // 3. Coffee scoop animation: dips in canister, arcs over dosing cup and tilts when scooping
    const targetScoop = this.isScooping && phase === 'dose' ? 1 : 0;
    this.scoopAnimPhase += (targetScoop - this.scoopAnimPhase) * Math.min(1, dt * 8);
    this.scoopGroup.visible = phase === 'dose' || phase === 'grind';
    if (this.scoopGroup.visible) {
      const p = this.scoopAnimPhase;
      const sx = THREE.MathUtils.lerp(-0.345, BaristaStation.SCALE_POS.x - 0.015, p);
      const sy = 0.098 + Math.sin(p * Math.PI) * 0.028 + (p > 0.7 ? Math.sin(elapsed * 18) * 0.0025 : 0);
      const sz = THREE.MathUtils.lerp(0.022, BaristaStation.SCALE_POS.z, p);
      this.scoopGroup.position.set(sx, sy, sz);
      this.scoopGroup.rotation.z = -0.15 - p * 0.85;
      this.scoopGroup.rotation.y = -0.35 + p * 0.45;
    }

    // 4. Falling beans physics (scoop -> dosing cup)
    const cupFloorY = 0.002 + (beansInCup / this.maxCupBeans) * 0.036;
    for (let i = 0; i < this.fallingBeans.length; i++) {
      const b = this.fallingBeans[i];
      if (!b.active) {
        this.dummy.position.set(0, -10, 0);
        this.dummy.scale.setScalar(0.0001);
        this.dummy.updateMatrix();
        this.fallingBeansMesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }
      b.vel.y -= 2.8 * dt;
      b.pos.addScaledVector(b.vel, dt);
      b.rot.x += b.rotVel.x * dt;
      b.rot.y += b.rotVel.y * dt;
      b.rot.z += b.rotVel.z * dt;
      if (b.pos.y <= cupFloorY) {
        b.active = false;
      }
      this.dummy.position.copy(b.pos);
      this.dummy.rotation.copy(b.rot);
      this.dummy.scale.setScalar(0.95);
      this.dummy.updateMatrix();
      this.fallingBeansMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.fallingBeansMesh.instanceMatrix.needsUpdate = true;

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
    for (let i = 0; i < this.fallingGrounds.length; i++) {
      const g = this.fallingGrounds[i];
      if (!showCascade) {
        this.dummy.position.set(0, -10, 0);
        this.dummy.scale.setScalar(0.0001);
        this.dummy.updateMatrix();
        this.fallingGroundsMesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }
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
  }
}
