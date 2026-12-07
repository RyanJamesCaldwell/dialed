import * as THREE from 'three';
import {
  createAnodizedBlackMaterial,
  createChromeMaterial,
  createCoffeeGroundsMaterial,
  createFlickAnodizedMaterial,
  createPolishedNeedleMaterial,
  createWalnutMaterial,
} from './materials';
import { EspressoScene } from './EspressoScene';
import { BaristaStation } from './BaristaStation';
import type { PrepState } from '../sim/extraction';
import { angleToSectorIndex } from '../sim/wdt';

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
 * Single pre-deformed low-poly organic coffee clump geometry (watertight deterministic perturbation).
 */
function createOrganicClumpGeometry(radius = 0.00125): THREE.BufferGeometry {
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
    pos.setXYZ(i, x * disp, y * disp * 0.82, z * disp);
  }
  geo.computeVertexNormals();
  return geo;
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
  private lastPuckKey = '';
  private wasGroundsVisible = false;
  private groundsUniforms: ReturnType<typeof createCoffeeGroundsMaterial>;

  private clumpMesh: THREE.InstancedMesh;
  private clumps: GroundClump[] = [];
  private lastVisibleClumps = 0;
  private readonly zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);
  private flickNeedlesGroup = new THREE.Group();
  private flickDeploy = 0;
  private dummy = new THREE.Object3D();

  private portafilterGroup: THREE.Group;
  private currentPos = new THREE.Vector3(0, -0.136, 0.13);
  private currentRotY = -0.45;
  private readonly grindTargetPos = new THREE.Vector3(
    BaristaStation.GRINDER_FORK_WORLD.x,
    BaristaStation.GRINDER_FORK_WORLD.y - EspressoScene.BASKET_BOTTOM_Y,
    BaristaStation.GRINDER_FORK_WORLD.z,
  );
  private readonly matTargetPos = new THREE.Vector3(0.0, -0.020 - EspressoScene.BASKET_BOTTOM_Y, 0.132);
  private readonly groupTargetPos = new THREE.Vector3(0, 0, 0);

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

    // 200 instanced 3D micro-clumps sharing the exact same dark-roast grounds material
    // (they genuinely dissolve to 0 as WDT distribution approaches "Silky Level"!)
    const clumpCount = 200;
    const clumpGeo = createOrganicClumpGeometry(0.00125);
    this.clumpMesh = new THREE.InstancedMesh(clumpGeo, this.groundsUniforms.material, clumpCount);
    this.clumpMesh.position.y = this.basketInnerY;
    this.clumpMesh.receiveShadow = true;
    for (let i = 0; i < clumpCount; i++) {
      const rNorm = Math.sqrt((i + 0.5) / clumpCount) * 0.89;
      const ang = i * 2.3999632 + Math.sin(i * 12.7) * 0.18;
      const cx = Math.cos(ang) * rNorm * 0.0268;
      const cz = Math.sin(ang) * rNorm * 0.0268;
      const scale = 0.45 + ((i * 37) % 10) * 0.1;
      const rotY = i * 1.1;
      const rotX = i * 0.7;
      this.clumps.push({
        x: cx,
        z: cz,
        rNorm,
        scale,
        rotY,
        rotX,
      });
      this.dummy.position.set(cx, 0.018, cz);
      this.dummy.rotation.set(rotX, rotY, 0);
      this.dummy.scale.setScalar(scale);
      this.dummy.updateMatrix();
      this.clumpMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.clumpMesh.instanceMatrix.needsUpdate = true;
    this.clumpMesh.computeBoundingSphere();
    // Keep count = MAX_CAPACITY permanently for Three r174 WebGPU InstancedMesh; hide inactive slots via zero-scale
    for (let i = 0; i < clumpCount; i++) {
      this.clumpMesh.setMatrixAt(i, this.zeroMatrix);
    }
    this.clumpMesh.instanceMatrix.needsUpdate = true;
    this.clumpMesh.visible = false;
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

    // 3. Subminimal Flick-style WDT pen (knurled matte-black anodized aluminum + 8 straight 0.35mm needles)
    const walnut = createWalnutMaterial();
    const flickMat = createFlickAnodizedMaterial();
    const needleMat = createPolishedNeedleMaterial();
    const chrome = createChromeMaterial();

    // Precision machined cylindrical pen body with tapered nose cone
    const bodyPts = [
      new THREE.Vector2(0.0052, 0.032),
      new THREE.Vector2(0.0068, 0.036),
      new THREE.Vector2(0.0068, 0.118),
      new THREE.Vector2(0.0062, 0.122),
      new THREE.Vector2(0.001, 0.122),
    ];
    const flickBody = new THREE.Mesh(new THREE.LatheGeometry(bodyPts, 36), flickMat);
    flickBody.castShadow = true;
    this.wdtTool.add(flickBody);

    // Subtle machined chrome accent ring near the nose + top flick retract button
    const accentRing = new THREE.Mesh(new THREE.TorusGeometry(0.00685, 0.00045, 10, 32), chrome);
    accentRing.rotation.x = Math.PI / 2;
    accentRing.position.y = 0.044;
    this.wdtTool.add(accentRing);

    const flickButton = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0042, 0.0046, 0.007, 24),
      createAnodizedBlackMaterial(),
    );
    flickButton.position.y = 0.125;
    this.wdtTool.add(flickButton);

    // 8 ultra-fine straight 0.35mm stainless acupuncture needles (6 outer ring + 2 inner asymmetric)
    const needleGeo = new THREE.CylinderGeometry(0.00018, 0.00016, 0.036, 8);
    const needleCoords: Array<[number, number]> = [
      [0.0044, 0.0],
      [0.0022, 0.0038],
      [-0.0022, 0.0038],
      [-0.0044, 0.0],
      [-0.0022, -0.0038],
      [0.0022, -0.0038],
      [0.0016, 0.0012],
      [-0.0018, -0.0014],
    ];
    for (const [nx, nz] of needleCoords) {
      const needle = new THREE.Mesh(needleGeo, needleMat);
      needle.position.set(nx, 0.017, nz);
      this.flickNeedlesGroup.add(needle);
    }
    this.wdtTool.add(this.flickNeedlesGroup);
    this.wdtTool.position.set(0, this.basketTopY + 0.005, 0);
    this.wdtTool.visible = false;
    this.portafilterGroup.add(this.wdtTool);

    // 4. Calibrated 58.5mm stainless & walnut tamper with chamfered precision base
    const basePts = [
      new THREE.Vector2(0.001, 0.0),
      new THREE.Vector2(0.0274, 0.0),
      new THREE.Vector2(0.0282, 0.0012),
      new THREE.Vector2(0.0282, 0.0105),
      new THREE.Vector2(0.0268, 0.012),
      new THREE.Vector2(0.012, 0.012),
    ];
    const baseDisk = new THREE.Mesh(new THREE.LatheGeometry(basePts, 48), chrome);
    baseDisk.castShadow = true;
    this.tamperTool.add(baseDisk);

    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.0112, 0.0122, 0.007, 28), chrome);
    collar.position.y = 0.0145;
    this.tamperTool.add(collar);

    const tamperPts = [
      new THREE.Vector2(0.0112, 0.016),
      new THREE.Vector2(0.0102, 0.026),
      new THREE.Vector2(0.0158, 0.050),
      new THREE.Vector2(0.0176, 0.065),
      new THREE.Vector2(0.0138, 0.076),
      new THREE.Vector2(0.0, 0.079),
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
        pos: this.grindTargetPos,
        rotY: -0.62,
      };
    }
    if (phase === 'dose' || phase === 'distribute' || phase === 'tamp') {
      // Resting solidly on the matte silicone barista tamping mat in front of the machine
      return {
        pos: this.matTargetPos,
        rotY: -0.45,
      };
    }
    // Locked into the E61 group head
    return {
      pos: this.groupTargetPos,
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
    this.groundsUniforms.smoothness.value = THREE.MathUtils.clamp(
      prep.distribution * 0.92 + compressed * 0.45,
      0,
      1,
    );

    const doseFill = Math.min(1.15, Math.max(0, (prep.doseGrams / 18.0) * groundFill));
    const baseHeight = (0.002 + doseFill * 0.0165) * (1 - compressed * 0.26);
    const clumpAmp = Math.pow(1 - prep.distribution, 1.35) * 0.0052 * (1 - compressed * 0.78) * groundFill;
    const moundAmp = Math.pow(1 - prep.distribution * 0.95, 1.2) * 0.005 * (1 - compressed * 0.9) * groundFill;
    const tiltSlope = phase === 'tamp' || !isPrep ? prep.tampTilt * 0.0065 : 0;
    const tiltCos = Math.cos(prep.tiltAngleRad);
    const tiltSin = Math.sin(prep.tiltAngleRad);

    // Dirty-gate the 697-vertex puck rebuild + 200-clump matrix rewrite:
    // skip entirely when hidden or when prep parameters have not changed
    if (!this.groundsGroup.visible) {
      if (this.wasGroundsVisible) {
        if (this.lastVisibleClumps > 0) {
          for (let i = 0; i < this.lastVisibleClumps; i++) {
            this.clumpMesh.setMatrixAt(i, this.zeroMatrix);
          }
          this.clumpMesh.instanceMatrix.needsUpdate = true;
          this.lastVisibleClumps = 0;
        }
        this.clumpMesh.visible = false;
        this.wasGroundsVisible = false;
      }
    } else {
      const sectorsKey = prep.wdtSectors
        ? prep.wdtSectors.map((v) => Math.round(v * 20)).join(',')
        : '';
      const puckKey = `${groundFill.toFixed(3)}|${prep.doseGrams.toFixed(2)}|${prep.distribution.toFixed(3)}|${compressed.toFixed(3)}|${tiltSlope.toFixed(4)}|${prep.tiltAngleRad.toFixed(2)}|${sectorsKey}`;
      if (puckKey !== this.lastPuckKey || !this.wasGroundsVisible) {
        this.lastPuckKey = puckKey;
        this.wasGroundsVisible = true;

        const peakBias = (1 - THREE.MathUtils.smoothstep(prep.distribution, 0.15, 0.85)) * (1 - compressed * 0.9);
        const peakX = 0.0058 * peakBias;
        const peakZ = -0.0046 * peakBias;

        const posAttr = this.groundsGeo.getAttribute('position') as THREE.BufferAttribute;
        const arr = posAttr.array as Float32Array;
        for (let i = 0; i < arr.length; i += 3) {
          const x = this.basePositions[i];
          const z = this.basePositions[i + 2];
          const rNorm = Math.min(1, Math.hypot(x, z) / 0.0294);
          const tiltOffset = ((x * tiltCos + z * tiltSin) / 0.0282) * tiltSlope;

          // Outer ring stays flush with the stainless basket wall (tiny 0.35mm bevel, no bright gap ring!)
          if (rNorm > 0.96) {
            arr[i + 1] = Math.max(0.0008, baseHeight - 0.00035 - tiltOffset);
            continue;
          }

          const rPeak = Math.min(1, Math.hypot(x - peakX, z - peakZ) / 0.031);
          const mound = Math.max(0, 1 - rPeak * rPeak) * moundAmp * (1.0 + 0.18 * peakBias);
          const clumps =
            (Math.sin(x * 195 + 1.2) * Math.cos(z * 175 - 0.7) * 0.6 +
              Math.sin((x + z) * 260) * 0.4) *
            clumpAmp *
            (1 - rNorm * 0.35);

          arr[i + 1] = Math.max(0.001, baseHeight + mound + clumps - tiltOffset);
        }
        posAttr.needsUpdate = true;
        this.groundsGeo.computeVertexNormals();

        // Dissolve 3D micro-clumps per WDT sector so un-raked zones stay visibly clumpy
        const sectors = prep.wdtSectors;
        const globalClumpRemain =
          (1 - THREE.MathUtils.smoothstep(prep.distribution, 0.25, 0.94)) * (1 - compressed * 0.92);
        const maxPool = Math.round(this.clumps.length * groundFill);
        let anyVisible = false;
        let highWater = 0;
        for (let i = 0; i < maxPool; i++) {
          const c = this.clumps[i];
          const localCov = sectors ? sectors[angleToSectorIndex(Math.atan2(-c.z, c.x))] ?? prep.distribution : prep.distribution;
          const localRemain = sectors
            ? (1 - THREE.MathUtils.smoothstep(localCov, 0.2, 0.92)) * (1 - compressed * 0.92)
            : globalClumpRemain;
          if (localRemain <= 0.03 || (!sectors && i >= Math.round(maxPool * globalClumpRemain))) {
            this.clumpMesh.setMatrixAt(i, this.zeroMatrix);
            continue;
          }
          const rPeak = Math.min(1, Math.hypot(c.x - peakX, c.z - peakZ) / 0.031);
          const mound = Math.max(0, 1 - rPeak * rPeak) * moundAmp * (1.0 + 0.18 * peakBias);
          const clumps =
            (Math.sin(c.x * 195 + 1.2) * Math.cos(c.z * 175 - 0.7) * 0.6 +
              Math.sin((c.x + c.z) * 260) * 0.4) *
            clumpAmp *
            (1 - c.rNorm * 0.35);
          const tiltOffset = ((c.x * tiltCos + c.z * tiltSin) / 0.0282) * tiltSlope;
          const surfY = Math.max(0.001, baseHeight + mound + clumps - tiltOffset);

          this.dummy.position.set(c.x, surfY + 0.00025, c.z);
          this.dummy.rotation.set(c.rotX, c.rotY, 0);
          const s = c.scale * (0.18 + localRemain * 0.85);
          this.dummy.scale.set(s, s * (0.25 + localRemain * 0.55), s);
          this.dummy.updateMatrix();
          this.clumpMesh.setMatrixAt(i, this.dummy.matrix);
          anyVisible = true;
          highWater = i + 1;
        }
        for (let i = maxPool; i < this.lastVisibleClumps; i++) {
          this.clumpMesh.setMatrixAt(i, this.zeroMatrix);
        }
        if (anyVisible || this.lastVisibleClumps > 0) {
          this.clumpMesh.instanceMatrix.needsUpdate = true;
        }
        this.clumpMesh.visible = anyVisible;
        this.lastVisibleClumps = Math.max(highWater, maxPool);
      }
    }

    // Subminimal Flick WDT pen animation + flick-out needle deployment
    this.wdtTool.visible = phase === 'distribute';
    const targetDeploy = phase === 'distribute' ? 1 : 0;
    this.flickDeploy += (targetDeploy - this.flickDeploy) * Math.min(1, dt * 11);
    this.flickNeedlesGroup.position.y = (1 - this.flickDeploy) * 0.032;
    if (this.wdtTool.visible) {
      const targetX = wdtCursor.x * 0.017;
      const targetZ = wdtCursor.y * 0.017;
      const targetY = this.basketInnerY + baseHeight + (wdtCursor.active ? -0.0025 : 0.015);
      this.wdtTool.position.x += (targetX - this.wdtTool.position.x) * Math.min(1, dt * 18);
      this.wdtTool.position.z += (targetZ - this.wdtTool.position.z) * Math.min(1, dt * 18);
      this.wdtTool.position.y += (targetY - this.wdtTool.position.y) * Math.min(1, dt * 15);
      // Slight natural barista wrist lean while raking
      this.wdtTool.rotation.z = -wdtCursor.x * 0.08;
      this.wdtTool.rotation.x = wdtCursor.y * 0.08;
    }

    // Calibrated 58.5mm tamper animation
    this.tamperTool.visible = phase === 'tamp';
    if (this.tamperTool.visible) {
      const hoverY = this.basketInnerY + baseHeight + (tampActive ? -0.0005 : 0.020);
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
