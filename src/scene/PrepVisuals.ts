import * as THREE from 'three';
import {
  createAnodizedBlackMaterial,
  createBrushedSteelMaterial,
  createChromeMaterial,
  createCoffeeGroundsMaterial,
  createWalnutMaterial,
} from './materials';
import { EspressoScene } from './EspressoScene';
import { BaristaStation } from './BaristaStation';
import type { PrepState } from '../sim/extraction';

export type GamePhase = 'dose' | 'grind' | 'distribute' | 'tamp' | 'lockin' | 'pull' | 'result';

interface GroundClump {
  x: number;
  z: number;
  rNorm: number;
  scale: number;
  rotY: number;
  rotX: number;
}

/**
 * 3D prep station visuals attached to the portafilter:
 * - Dynamic dark-roast coffee grounds mound + 200 instanced 3D micro-clumps/particles inside the 58mm basket
 *   (empty during Dose, fills progressively while grinding, breaks up during WDT, compacts on Tamp)
 * - Magnetic anodized dosing funnel snapped onto the rim during Grind & WDT
 * - WDT needle rake tool during distribution
 * - Calibrated 58.5mm tamper during tamping
 */
export class PrepVisuals {
  readonly groundsGroup = new THREE.Group();
  readonly dosingFunnel: THREE.Mesh;
  readonly wdtTool = new THREE.Group();
  readonly tamperTool = new THREE.Group();

  private groundsMesh: THREE.Mesh;
  private groundsGeo: THREE.BufferGeometry;
  private basePositions: Float32Array;
  private groundsUniforms: ReturnType<typeof createCoffeeGroundsMaterial>;

  private clumpMesh: THREE.InstancedMesh;
  private clumps: GroundClump[] = [];
  private dummy = new THREE.Object3D();

  private portafilterGroup: THREE.Group;
  private currentPos = new THREE.Vector3(0, -0.136, 0.13);
  private currentRotY = -0.45;

  private readonly basketTopY = EspressoScene.BASKET_BOTTOM_Y + 0.021;
  private readonly basketInnerY = EspressoScene.BASKET_BOTTOM_Y + 0.003;

  constructor(portafilterGroup: THREE.Group) {
    this.portafilterGroup = portafilterGroup;

    // 1. Deformable coffee grounds bed inside the basket (flush against inner basket wall)
    const rad = 0.0294;
    const rings = 16;
    const segs = 40;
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
        uvs.push(0.5 + x / (rad * 2), 0.5 + z / (rad * 2));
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

    // 200 instanced 3D micro-clumps & coarse coffee ground particles on the surface
    const clumpCount = 200;
    const clumpGeo = new THREE.DodecahedronGeometry(0.00145, 0);
    const clumpMat = new THREE.MeshStandardMaterial({
      color: 0x241006,
      roughness: 0.94,
      metalness: 0.0,
    });
    this.clumpMesh = new THREE.InstancedMesh(clumpGeo, clumpMat, clumpCount);
    this.clumpMesh.position.y = this.basketInnerY;
    this.clumpMesh.receiveShadow = true;
    for (let i = 0; i < clumpCount; i++) {
      const rNorm = Math.sqrt((i + 0.5) / clumpCount) * 0.91;
      const ang = i * 2.3999632 + Math.sin(i * 12.7) * 0.18;
      this.clumps.push({
        x: Math.cos(ang) * rNorm * 0.0268,
        z: Math.sin(ang) * rNorm * 0.0268,
        rNorm,
        scale: 0.45 + ((i * 37) % 10) * 0.11,
        rotY: i * 1.1,
        rotX: i * 0.7,
      });
    }
    this.groundsGroup.add(this.clumpMesh);
    this.portafilterGroup.add(this.groundsGroup);

    // 2. Magnetic anodized-black 58mm dosing funnel (sits on rim during Grind & WDT)
    const funnelPts = [
      new THREE.Vector2(0.0282, 0.0),
      new THREE.Vector2(0.031, 0.0),
      new THREE.Vector2(0.0345, 0.015),
      new THREE.Vector2(0.0332, 0.0155),
      new THREE.Vector2(0.0286, 0.002),
    ];
    this.dosingFunnel = new THREE.Mesh(
      new THREE.LatheGeometry(funnelPts, 48),
      createAnodizedBlackMaterial(),
    );
    this.dosingFunnel.position.y = this.basketTopY - 0.0005;
    this.dosingFunnel.castShadow = true;
    this.dosingFunnel.visible = false;
    this.portafilterGroup.add(this.dosingFunnel);

    // 3. WDT needle rake tool (walnut handle + 6 fine stainless steel needles)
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

    // 4. Calibrated 58.5mm stainless & walnut tamper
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

  private getTargetPortafilterTransform(phase: GamePhase): { pos: THREE.Vector3; rotY: number } {
    if (phase === 'grind') {
      // Resting squarely on the grinder fork beneath the angled exit chute
      return {
        pos: new THREE.Vector3(
          BaristaStation.GRINDER_FORK_WORLD.x,
          BaristaStation.GRINDER_FORK_WORLD.y - EspressoScene.BASKET_BOTTOM_Y,
          BaristaStation.GRINDER_FORK_WORLD.z,
        ),
        rotY: -0.62,
      };
    }
    if (phase === 'dose' || phase === 'distribute' || phase === 'tamp') {
      // Resting solidly on the matte silicone barista tamping mat in front of the machine
      return {
        pos: new THREE.Vector3(0.0, -0.020 - EspressoScene.BASKET_BOTTOM_Y, 0.132),
        rotY: -0.45,
      };
    }
    // Locked into the E61 group head
    return {
      pos: new THREE.Vector3(0, 0, 0),
      rotY: 0,
    };
  }

  /**
   * Updates portafilter station position, grounds surface relief + 3D clumps, funnel, WDT, and tamper.
   */
  update(
    phase: GamePhase,
    prep: PrepState,
    grindProgress: number,
    wdtCursor: { x: number; y: number; active: boolean },
    tampActive: boolean,
    dt: number,
  ): void {
    const target = this.getTargetPortafilterTransform(phase);
    const speed = phase === 'lockin' ? 6.5 : 5.2;
    const alpha = 1 - Math.exp(-dt * speed);
    this.currentPos.lerp(target.pos, alpha);
    this.currentRotY += (target.rotY - this.currentRotY) * alpha;
    this.portafilterGroup.position.copy(this.currentPos);
    this.portafilterGroup.rotation.y = this.currentRotY;

    // Grounds are EMPTY during 'dose' (beans are still whole in the dosing cup!)
    // During 'grind', grounds fill up smoothly with grindProgress (0 -> 1)
    const groundFill =
      phase === 'dose' ? 0 : phase === 'grind' ? Math.max(0, Math.min(1, grindProgress)) : 1;
    this.groundsGroup.visible = groundFill > 0.02 && prep.doseGrams > 0.2;

    // Magnetic dosing funnel on rim during grind & WDT
    this.dosingFunnel.visible = phase === 'grind' || phase === 'distribute';

    const isPrep = phase === 'dose' || phase === 'grind' || phase === 'distribute' || phase === 'tamp';
    this.groundsUniforms.grindCoarseness.value = (prep.grindSetting - 1) / 8;
    const compressed = phase === 'tamp' || !isPrep ? prep.tampPressure : 0;
    this.groundsUniforms.tampCompression.value = compressed;

    const doseFill = Math.min(1.15, Math.max(0, (prep.doseGrams / 18.0) * groundFill));
    const baseHeight = (0.002 + doseFill * 0.0165) * (1 - compressed * 0.26);
    const clumpAmp = (1 - prep.distribution) * 0.0054 * (1 - compressed * 0.65) * groundFill;
    const moundAmp = (1 - prep.distribution * 0.88) * 0.0052 * (1 - compressed * 0.85) * groundFill;
    const tiltSlope = phase === 'tamp' || !isPrep ? prep.tampTilt * 0.0065 : 0;
    const tiltCos = Math.cos(prep.tiltAngleRad);
    const tiltSin = Math.sin(prep.tiltAngleRad);

    const posAttr = this.groundsGeo.getAttribute('position') as THREE.BufferAttribute;
    const arr = posAttr.array as Float32Array;
    for (let i = 0; i < arr.length; i += 3) {
      const x = this.basePositions[i];
      const z = this.basePositions[i + 2];
      const rNorm = Math.min(1, Math.hypot(x, z) / 0.0294);

      // Outer ring drops slightly into a flush skirt against the inner stainless basket wall
      if (rNorm > 0.96) {
        arr[i + 1] = Math.max(0.0005, baseHeight - 0.003);
        continue;
      }

      const mound = (1 - rNorm * rNorm) * moundAmp;
      const clumps =
        (Math.sin(x * 195 + 1.2) * Math.cos(z * 175 - 0.7) * 0.6 +
          Math.sin((x + z) * 260) * 0.4) *
        clumpAmp *
        (1 - rNorm * 0.35);
      const tiltOffset = ((x * tiltCos + z * tiltSin) / 0.0282) * tiltSlope;

      arr[i + 1] = Math.max(0.001, baseHeight + mound + clumps - tiltOffset);
    }
    posAttr.needsUpdate = true;
    this.groundsGeo.computeVertexNormals();

    // Update 200 instanced 3D micro-clumps resting on the surface (flatten as WDT + tamp progress)
    const visibleClumps = Math.round(
      this.clumps.length * groundFill * (1 - compressed * 0.82),
    );
    const clumpHeightScale = (1 - prep.distribution * 0.62) * (1 - compressed * 0.8);
    for (let i = 0; i < this.clumps.length; i++) {
      if (i >= visibleClumps || !this.groundsGroup.visible) {
        this.dummy.position.set(0, -10, 0);
        this.dummy.scale.setScalar(0.0001);
        this.dummy.updateMatrix();
        this.clumpMesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }
      const c = this.clumps[i];
      const mound = (1 - c.rNorm * c.rNorm) * moundAmp;
      const clumps =
        (Math.sin(c.x * 195 + 1.2) * Math.cos(c.z * 175 - 0.7) * 0.6 +
          Math.sin((c.x + c.z) * 260) * 0.4) *
        clumpAmp *
        (1 - c.rNorm * 0.35);
      const tiltOffset = ((c.x * tiltCos + c.z * tiltSin) / 0.0282) * tiltSlope;
      const surfY = Math.max(0.001, baseHeight + mound + clumps - tiltOffset);

      this.dummy.position.set(c.x, surfY + 0.0004, c.z);
      this.dummy.rotation.set(c.rotX, c.rotY, 0);
      const s = c.scale * (0.45 + clumpHeightScale * 0.95);
      this.dummy.scale.set(s, s * (0.45 + clumpHeightScale * 0.55), s);
      this.dummy.updateMatrix();
      this.clumpMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.clumpMesh.instanceMatrix.needsUpdate = true;

    // WDT tool animation
    this.wdtTool.visible = phase === 'distribute';
    if (this.wdtTool.visible) {
      const targetX = wdtCursor.x * 0.016;
      const targetZ = wdtCursor.y * 0.016;
      const targetY = this.basketInnerY + baseHeight + (wdtCursor.active ? -0.002 : 0.018);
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

  snapToPhase(phase: GamePhase): void {
    const target = this.getTargetPortafilterTransform(phase);
    this.currentPos.copy(target.pos);
    this.currentRotY = target.rotY;
    this.portafilterGroup.position.copy(this.currentPos);
    this.portafilterGroup.rotation.y = this.currentRotY;
  }
}
