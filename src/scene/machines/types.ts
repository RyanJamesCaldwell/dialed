import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { MachineId } from '../../sim/machines';

/**
 * Normalizes and merges static BufferGeometries that share a material into a single draw call,
 * disposing all intermediate input geometries.
 */
export function mergeStaticGeometries(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const normalized = geos.map((g) => {
    const nonIndexed = g.index ? g.toNonIndexed() : g;
    if (nonIndexed !== g) g.dispose();
    return nonIndexed;
  });
  const merged = mergeGeometries(normalized, false);
  for (const g of normalized) g.dispose();
  if (!merged) {
    throw new Error('mergeStaticGeometries: failed to merge geometries');
  }
  return merged;
}

export interface MachineRig {
  id: MachineId;
  root: THREE.Group;
  setControl(active01: number): void;
  setGauge(brewBar: number, steamBar: number, pulseAmp: number, elapsed: number): void;
  dispose(): void;
}

export interface AnalogGaugeHandle {
  group: THREE.Group;
  /** Sets needle to normalized 0..1 dial deflection */
  setNeedle(frac01: number): void;
  dispose(): void;
}

const GAUGE_START_ANGLE = Math.PI * 0.78;
const GAUGE_SWEEP_ANGLE = Math.PI * 1.44;

/**
 * Generates an enamel analog gauge face texture WITHOUT a baked needle
 * so a live 3D needle mesh can animate over the dial.
 */
export function createDialFaceTexture(
  title: string,
  maxVal: number,
  greenRange?: [number, number],
  darkFace = false,
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = darkFace ? '#181513' : '#efe6d6';
  ctx.beginPath();
  ctx.arc(128, 128, 122, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = darkFace ? 'rgba(245,235,220,0.22)' : 'rgba(40,30,22,0.22)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(128, 128, 110, 0, Math.PI * 2);
  ctx.stroke();

  if (greenRange) {
    const a0 = GAUGE_START_ANGLE + (greenRange[0] / maxVal) * GAUGE_SWEEP_ANGLE;
    const a1 = GAUGE_START_ANGLE + (greenRange[1] / maxVal) * GAUGE_SWEEP_ANGLE;
    ctx.strokeStyle = darkFace ? '#4aa866' : '#3c8f54';
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(128, 128, 92, a0, a1);
    ctx.stroke();
  }

  const ticks = maxVal <= 3 ? 10 : 16;
  for (let i = 0; i <= ticks; i++) {
    const t = i / ticks;
    const a = GAUGE_START_ANGLE + t * GAUGE_SWEEP_ANGLE;
    const major = i % 2 === 0;
    const r0 = major ? 80 : 88;
    const r1 = 102;
    ctx.strokeStyle = darkFace ? '#e6dccb' : '#231b15';
    ctx.lineWidth = major ? 3 : 1.6;
    ctx.beginPath();
    ctx.moveTo(128 + Math.cos(a) * r0, 128 + Math.sin(a) * r0);
    ctx.lineTo(128 + Math.cos(a) * r1, 128 + Math.sin(a) * r1);
    ctx.stroke();
  }

  ctx.fillStyle = darkFace ? '#cfc3b0' : '#3b2f26';
  ctx.font = '700 20px "SF Pro Display", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(title, 128, 186);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Builds an analog pressure gauge with chrome bezel, enamel dial face,
 * live pivoting 3D needle mesh, and brass/steel center cap.
 */
export function createAnalogGauge(options: {
  title: string;
  maxVal: number;
  greenRange?: [number, number];
  radius?: number;
  darkFace?: boolean;
  bezelMaterial: THREE.Material;
  capMaterial: THREE.Material;
  needleColor?: number;
}): AnalogGaugeHandle {
  const r = options.radius ?? 0.024;
  const faceR = r * 0.875;
  const group = new THREE.Group();

  const bezel = new THREE.Mesh(
    new THREE.CylinderGeometry(r, r, 0.01, 36),
    options.bezelMaterial,
  );
  bezel.rotation.x = Math.PI / 2;
  group.add(bezel);

  const tex = createDialFaceTexture(
    options.title,
    options.maxVal,
    options.greenRange,
    options.darkFace ?? false,
  );
  const faceMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.28, metalness: 0.02 });
  const face = new THREE.Mesh(new THREE.CircleGeometry(faceR, 32), faceMat);
  face.position.z = 0.0054;
  group.add(face);

  // Pivoting 3D needle oriented along +X in local space
  const needlePivot = new THREE.Group();
  needlePivot.position.z = 0.0064;

  const needleLen = faceR * 0.78;
  const tailLen = faceR * 0.22;
  const needleGeo = new THREE.BoxGeometry(needleLen + tailLen, r * 0.055, 0.0006);
  needleGeo.translate((needleLen - tailLen) * 0.5, 0, 0);
  const needleMat = new THREE.MeshStandardMaterial({
    color: options.needleColor ?? (options.darkFace ? 0xe8643a : 0x1c1510),
    roughness: 0.35,
    metalness: 0.3,
  });
  const needleMesh = new THREE.Mesh(needleGeo, needleMat);
  needlePivot.add(needleMesh);
  group.add(needlePivot);

  const cap = new THREE.Mesh(
    new THREE.CylinderGeometry(r * 0.11, r * 0.11, 0.0018, 16),
    options.capMaterial,
  );
  cap.rotation.x = Math.PI / 2;
  cap.position.z = 0.0069;
  group.add(cap);

  const setNeedle = (frac01: number) => {
    const f = Math.max(0, Math.min(1, frac01));
    const a = GAUGE_START_ANGLE + f * GAUGE_SWEEP_ANGLE;
    needlePivot.rotation.z = -a;
  };
  setNeedle(0);

  let disposed = false;
  return {
    group,
    setNeedle,
    dispose() {
      if (disposed) return;
      disposed = true;
      tex.dispose();
    },
  };
}

/**
 * Recursively disposes geometries, materials, and non-shared textures under an Object3D.
 */
export function disposeObjectTree(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh) {
      if (mesh.geometry) geometries.add(mesh.geometry);
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        if (!m) continue;
        materials.add(m);
        for (const val of Object.values(m)) {
          if (val && typeof val === 'object' && 'isTexture' in val && (val as THREE.Texture).isTexture) {
            textures.add(val as THREE.Texture);
          }
        }
      }
    }
  });

  for (const g of geometries) g.dispose();
  for (const m of materials) m.dispose();
  // Never dispose the shared DataTexture surface tile if referenced
  for (const t of textures) {
    if ((t as unknown as { isDataTexture?: boolean }).isDataTexture) continue;
    t.dispose();
  }
}
