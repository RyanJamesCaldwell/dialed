import * as THREE from 'three';
import {
  createBrushedSteelMaterial,
  createChromeMaterial,
  createCoffeeGroundsMaterial,
  createWalnutMaterial,
} from './materials';
import { EspressoScene } from './EspressoScene';
import type { PrepState } from '../sim/extraction';

export type GamePhase = 'dose' | 'grind' | 'distribute' | 'tamp' | 'lockin' | 'pull' | 'result';

/**
 * 3D prep station visuals attached to the portafilter:
 * - Dynamic coffee grounds mound inside the 58mm basket (reacts to dose, grind, WDT evenness, tamp & tilt)
 * - WDT needle rake tool during distribution
 * - Calibrated 58.5mm tamper during tamping
 */
export class PrepVisuals {
  readonly groundsGroup = new THREE.Group();
  readonly wdtTool = new THREE.Group();
  readonly tamperTool = new THREE.Group();

  private groundsMesh: THREE.Mesh;
  private groundsGeo: THREE.BufferGeometry;
  private basePositions: Float32Array;
  private groundsUniforms: ReturnType<typeof createCoffeeGroundsMaterial>;

  private portafilterGroup: THREE.Group;
  private lockinProgress = 0; // 0 = prep position forward/open, 1 = locked into group head

  private readonly basketTopY = EspressoScene.BASKET_BOTTOM_Y + 0.021;
  private readonly basketInnerY = EspressoScene.BASKET_BOTTOM_Y + 0.004;

  constructor(portafilterGroup: THREE.Group) {
    this.portafilterGroup = portafilterGroup;

    // 1. Deformable coffee grounds bed inside the basket
    const rad = 0.0278;
    const rings = 14;
    const segs = 36;
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    for (let r = 0; r <= rings; r++) {
      const rf = r / rings;
      const radius = rf * rad;
      for (let s = 0; s <= segs; s++) {
        const theta = (s / segs) * Math.PI * 2;
        const x = Math.cos(theta) * radius;
        const z = Math.sin(theta) * radius;
        positions.push(x, 0, z);
        uvs.push(0.5 + (x / (rad * 2)), 0.5 + (z / (rad * 2)));
      }
    }

    for (let r = 0; r < rings; r++) {
      for (let s = 0; s < segs; s++) {
        const a = r * (segs + 1) + s;
        const b = a + segs + 1;
        // Counter-clockwise when viewed from +Y so top surface faces upward
        indices.push(a, a + 1, b);
        indices.push(b, a + 1, b + 1);
      }
    }

    this.groundsGeo = new THREE.BufferGeometry();
    this.groundsGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    this.groundsGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    this.groundsGeo.setIndex(indices);
    this.groundsGeo.computeVertexNormals();
    this.basePositions = new Float32Array(positions);

    this.groundsUniforms = createCoffeeGroundsMaterial();
    this.groundsUniforms.material.side = THREE.DoubleSide;
    this.groundsMesh = new THREE.Mesh(this.groundsGeo, this.groundsUniforms.material);
    this.groundsMesh.position.y = this.basketInnerY;
    this.groundsMesh.receiveShadow = true;
    this.groundsGroup.add(this.groundsMesh);
    this.portafilterGroup.add(this.groundsGroup);

    // 2. WDT needle rake tool (walnut handle + 6 fine stainless steel needles)
    const walnut = createWalnutMaterial();
    const steel = createBrushedSteelMaterial({ tint: 0xdad8d4, baseRoughness: 0.18 });
    const wdtHandle = new THREE.Mesh(new THREE.CylinderGeometry(0.0085, 0.0072, 0.055, 24), walnut);
    wdtHandle.position.y = 0.058;
    this.wdtTool.add(wdtHandle);

    const needleGeo = new THREE.CylinderGeometry(0.00035, 0.00025, 0.036, 6);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const needle = new THREE.Mesh(needleGeo, steel);
      needle.position.set(Math.cos(a) * 0.0065, 0.018, Math.sin(a) * 0.0065);
      needle.rotation.z = -Math.cos(a) * 0.14;
      needle.rotation.x = Math.sin(a) * 0.14;
      this.wdtTool.add(needle);
    }
    this.wdtTool.position.set(0, this.basketTopY + 0.005, 0);
    this.wdtTool.visible = false;
    this.portafilterGroup.add(this.wdtTool);

    // 3. Calibrated 58.5mm stainless & walnut tamper
    const chrome = createChromeMaterial();
    const baseDisk = new THREE.Mesh(new THREE.CylinderGeometry(0.0272, 0.0274, 0.011, 48), chrome);
    baseDisk.position.y = 0.0055;
    baseDisk.castShadow = true;
    this.tamperTool.add(baseDisk);

    const tamperPts = [
      new THREE.Vector2(0.012, 0.011),
      new THREE.Vector2(0.010, 0.024),
      new THREE.Vector2(0.0155, 0.048),
      new THREE.Vector2(0.0175, 0.064),
      new THREE.Vector2(0.014, 0.075),
      new THREE.Vector2(0.0, 0.078),
    ];
    const tamperHandle = new THREE.Mesh(new THREE.LatheGeometry(tamperPts, 32), walnut);
    tamperHandle.castShadow = true;
    this.tamperTool.add(tamperHandle);

    this.tamperTool.position.set(0, this.basketTopY + 0.032, 0);
    this.tamperTool.visible = false;
    this.portafilterGroup.add(this.tamperTool);
  }

  /**
   * Updates portafilter position (prep vs locked-in), grounds surface relief, WDT, and tamper.
   */
  update(
    phase: GamePhase,
    prep: PrepState,
    wdtCursor: { x: number; y: number; active: boolean },
    tampActive: boolean,
    dt: number,
  ): void {
    const isPrep = phase === 'dose' || phase === 'grind' || phase === 'distribute' || phase === 'tamp';
    const targetLock = isPrep ? 0 : 1;
    const speed = phase === 'lockin' ? 5.5 : 4.2;
    this.lockinProgress += (targetLock - this.lockinProgress) * (1 - Math.exp(-dt * speed));

    // Smoothly slide portafilter forward & lower during prep so basket is clearly open to camera
    const inv = 1 - this.lockinProgress;
    this.portafilterGroup.position.set(
      0,
      -0.028 * inv,
      0.068 * inv,
    );
    // Twist bayonet lock-in rotation as it seats into the group head
    this.portafilterGroup.rotation.y = -0.52 * inv;

    // Grounds visible whenever dose > 0 and during prep
    this.groundsGroup.visible = prep.doseGrams > 0.2;

    // Update TSL uniforms for grind coarseness & tamp compression
    this.groundsUniforms.grindCoarseness.value = (prep.grindSetting - 1) / 8;
    const compressed = phase === 'tamp' || !isPrep ? prep.tampPressure : 0;
    this.groundsUniforms.tampCompression.value = compressed;

    // Sculpt grounds surface vertices: mound height from dose, clumps from (1 - distribution), tilt from tampTilt
    const doseFill = Math.min(1.15, Math.max(0, prep.doseGrams / 18.0));
    const baseHeight = (0.004 + doseFill * 0.0155) * (1 - compressed * 0.26);
    const clumpAmp = (1 - prep.distribution) * 0.0052 * (1 - compressed * 0.6);
    const moundAmp = (1 - prep.distribution * 0.85) * 0.0045 * (1 - compressed * 0.85);
    const tiltSlope = (phase === 'tamp' || !isPrep) ? prep.tampTilt * 0.0065 : 0;
    const tiltCos = Math.cos(prep.tiltAngleRad);
    const tiltSin = Math.sin(prep.tiltAngleRad);

    const posAttr = this.groundsGeo.getAttribute('position') as THREE.BufferAttribute;
    const arr = posAttr.array as Float32Array;
    for (let i = 0; i < arr.length; i += 3) {
      const x = this.basePositions[i];
      const z = this.basePositions[i + 2];
      const rNorm = Math.min(1, Math.hypot(x, z) / 0.0278);

      // Center peak before distribution + asymmetric clumpy waves
      const mound = (1 - rNorm * rNorm) * moundAmp;
      const clumps =
        (Math.sin(x * 180 + 1.2) * Math.cos(z * 165 - 0.7) * 0.6 +
          Math.sin((x + z) * 240) * 0.4) *
        clumpAmp *
        (1 - rNorm * 0.35);
      // Tilt depression along tiltAngleRad
      const tiltOffset = ((x * tiltCos + z * tiltSin) / 0.0278) * tiltSlope;

      arr[i + 1] = Math.max(0.001, baseHeight + mound + clumps - tiltOffset);
    }
    posAttr.needsUpdate = true;
    this.groundsGeo.computeVertexNormals();

    // WDT tool animation
    this.wdtTool.visible = phase === 'distribute';
    if (this.wdtTool.visible) {
      const targetX = wdtCursor.x * 0.016;
      const targetZ = wdtCursor.y * 0.016;
      const targetY = this.basketInnerY + baseHeight + (wdtCursor.active ? -0.003 : 0.014);
      this.wdtTool.position.x += (targetX - this.wdtTool.position.x) * Math.min(1, dt * 16);
      this.wdtTool.position.z += (targetZ - this.wdtTool.position.z) * Math.min(1, dt * 16);
      this.wdtTool.position.y += (targetY - this.wdtTool.position.y) * Math.min(1, dt * 14);
    }

    // Tamper animation
    this.tamperTool.visible = phase === 'tamp';
    if (this.tamperTool.visible) {
      const hoverY = this.basketInnerY + baseHeight + (tampActive ? 0.0 : 0.022);
      this.tamperTool.position.y += (hoverY - this.tamperTool.position.y) * Math.min(1, dt * 14);
      const tiltRad = prep.tampTilt * 0.24;
      this.tamperTool.rotation.z = -tiltCos * tiltRad;
      this.tamperTool.rotation.x = tiltSin * tiltRad;
    }
  }

  snapLockin(locked: boolean): void {
    this.lockinProgress = locked ? 1 : 0;
  }
}
