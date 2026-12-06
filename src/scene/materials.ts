import * as THREE from 'three';
import { MeshPhysicalNodeMaterial, MeshStandardNodeMaterial } from 'three/webgpu';
import {
  Fn,
  float,
  vec2,
  vec3,
  uv,
  sin,
  cos,
  fract,
  floor,
  dot,
  mix,
  smoothstep,
  length,
  clamp,
  uniform,
  positionLocal,
} from 'three/tsl';

// Lightweight 2D value noise in TSL
const hash21 = Fn(([p]: [any]) => {
  const p3 = fract(p.mul(vec2(123.34, 456.21)));
  const d = dot(p3, p3.add(45.32));
  return fract(p3.x.add(d).mul(p3.y.add(d)));
});

const noise2D = Fn(([p]: [any]) => {
  const i = floor(p);
  const f = fract(p);
  const u = f.mul(f).mul(float(3.0).sub(f.mul(2.0)));
  const a = hash21(i);
  const b = hash21(i.add(vec2(1.0, 0.0)));
  const c = hash21(i.add(vec2(0.0, 1.0)));
  const d = hash21(i.add(vec2(1.0, 1.0)));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
});

/**
 * Brushed stainless steel with fine directional grain and anisotropic highlights.
 */
export function createBrushedSteelMaterial(options?: {
  tint?: number;
  baseRoughness?: number;
  streakScaleX?: number;
  streakScaleY?: number;
}): MeshPhysicalNodeMaterial {
  const mat = new MeshPhysicalNodeMaterial();
  const baseColor = new THREE.Color(options?.tint ?? 0xd4d2ce);
  const baseRough = options?.baseRoughness ?? 0.24;
  const sx = options?.streakScaleX ?? 180.0;
  const sy = options?.streakScaleY ?? 14.0;

  const grain = noise2D(vec2(uv().x.mul(sx), uv().y.mul(sy)));
  const fineGrain = noise2D(vec2(uv().x.mul(sx * 2.3), uv().y.mul(sy * 1.5)));
  const brushed = grain.mul(0.65).add(fineGrain.mul(0.35));

  mat.colorNode = vec3(baseColor.r, baseColor.g, baseColor.b).mul(
    float(0.92).add(brushed.mul(0.14)),
  );
  mat.metalnessNode = float(0.96);
  mat.roughnessNode = clamp(float(baseRough).add(brushed.sub(0.5).mul(0.14)), 0.1, 0.52);
  mat.anisotropy = 0.72;
  mat.anisotropyRotation = 0;
  mat.clearcoat = 0.08;
  mat.clearcoatRoughness = 0.3;
  return mat;
}

/**
 * Mirror-polished chrome for E61 group head & portafilter collar.
 */
export function createChromeMaterial(): MeshPhysicalNodeMaterial {
  const mat = new MeshPhysicalNodeMaterial();
  const micro = noise2D(uv().mul(90.0));
  mat.colorNode = vec3(0.95, 0.94, 0.92);
  mat.metalnessNode = float(1.0);
  mat.roughnessNode = float(0.055).add(micro.mul(0.025));
  mat.clearcoat = 0.35;
  mat.clearcoatRoughness = 0.06;
  return mat;
}

/**
 * Dark satin anodized metal for machine accents and scale housing.
 */
export function createAnodizedBlackMaterial(): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial();
  const micro = noise2D(uv().mul(140.0));
  mat.colorNode = vec3(0.065, 0.063, 0.066).add(micro.mul(0.012));
  mat.metalnessNode = float(0.35);
  mat.roughnessNode = float(0.56).add(micro.mul(0.1));
  return mat;
}

/**
 * Turned walnut handle with flowing wood grain.
 */
export function createWalnutMaterial(): MeshPhysicalNodeMaterial {
  const mat = new MeshPhysicalNodeMaterial();
  const p = positionLocal.mul(vec3(26.0, 26.0, 5.5));
  const warp = noise2D(vec2(p.x.mul(0.7), p.z.mul(0.45))).mul(2.4);
  const rings = sin(length(vec2(p.x, p.y)).mul(2.8).add(warp)).mul(0.5).add(0.5);
  const pore = noise2D(vec2(p.x.mul(6.0), p.z.mul(1.2)));

  const lightWood = vec3(0.28, 0.15, 0.08);
  const darkWood = vec3(0.09, 0.045, 0.022);
  mat.colorNode = mix(darkWood, lightWood, rings.mul(0.8).add(pore.mul(0.2)));
  mat.metalnessNode = float(0.02);
  mat.roughnessNode = float(0.34).add(pore.mul(0.14));
  mat.clearcoat = 0.28;
  mat.clearcoatRoughness = 0.25;
  return mat;
}

/**
 * Precision laser-cut perforated bottomless filter basket underside.
 * Supports a `wetness` uniform (0 = dry steel + dark grounds, 1 = glistening espresso film).
 */
export function createPerforatedBasketMaterial() {
  const wetness = uniform(0.0);
  const mat = new MeshPhysicalNodeMaterial();

  // uv centered at (0.5, 0.5) on bottom disk
  const centered = uv().sub(vec2(0.5, 0.5)).mul(2.0);
  const r = length(centered);

  // Hex-like perforated grid inside r < 0.84
  const gridScale = float(28.0);
  const gPos = centered.mul(gridScale);
  const row = floor(gPos.y);
  const shiftedX = gPos.x.add(fract(row.mul(0.5)));
  const cell = fract(vec2(shiftedX, gPos.y)).sub(vec2(0.5, 0.5));
  const holeDist = length(cell);

  // Crisp micro-hole mask inside perforated zone
  const inZone = smoothstep(0.86, 0.80, r);
  const holeMask = smoothstep(0.29, 0.20, holeDist).mul(inZone);

  const brushed = noise2D(vec2(centered.x.mul(90.0), centered.y.mul(18.0)));
  const steelColor = vec3(0.76, 0.74, 0.71).mul(float(0.92).add(brushed.mul(0.12)));
  const wetEspressoColor = vec3(0.14, 0.055, 0.018);
  const dryHoleColor = vec3(0.055, 0.032, 0.018);
  const wetHoleColor = vec3(0.24, 0.095, 0.025);

  const surfaceSteel = mix(steelColor, wetEspressoColor, wetness.mul(0.72).mul(inZone));
  const holeCol = mix(dryHoleColor, wetHoleColor, wetness);

  mat.colorNode = mix(surfaceSteel, holeCol, holeMask);
  mat.metalnessNode = mix(float(0.94), float(0.15), holeMask.max(wetness.mul(0.55).mul(inZone)));
  mat.roughnessNode = mix(
    mix(float(0.22), float(0.08), wetness.mul(inZone)),
    float(0.55),
    holeMask.mul(float(1.0).sub(wetness.mul(0.7))),
  );
  mat.clearcoat = 0.4;
  mat.clearcoatRoughness = 0.08;

  return { material: mat, wetness };
}

/**
 * Thick-walled borosilicate espresso glass with realistic refraction.
 */
export function createEspressoGlassMaterial(): MeshPhysicalNodeMaterial {
  const mat = new MeshPhysicalNodeMaterial();
  mat.color = new THREE.Color(0xffffff);
  mat.transmission = 0.94;
  mat.opacity = 1.0;
  mat.transparent = true;
  mat.ior = 1.47;
  mat.thickness = 0.009;
  mat.roughness = 0.035;
  mat.metalness = 0.0;
  mat.attenuationColor = new THREE.Color(0xfff5e8);
  mat.attenuationDistance = 0.14;
  mat.envMapIntensity = 1.35;
  mat.clearcoat = 0.5;
  mat.clearcoatRoughness = 0.03;
  return mat;
}

/**
 * Soft contact shadow disc placed under the espresso glass on the scale pad.
 */
export function createContactShadowMaterial(): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial();
  const d = length(uv().sub(vec2(0.5, 0.5)).mul(2.0));
  const alpha = smoothstep(1.0, 0.25, d).mul(0.68);
  mat.colorNode = vec3(0.01, 0.008, 0.006);
  mat.opacityNode = alpha;
  mat.transparent = true;
  mat.roughnessNode = float(1.0);
  mat.metalnessNode = float(0.0);
  mat.depthWrite = false;
  return mat;
}

/**
 * Roasted coffee grounds material with deep espresso-roast granular micro-texture.
 */
export function createCoffeeGroundsMaterial() {
  const grindCoarseness = uniform(0.45); // 0 = ultra-fine, 1 = coarse
  const tampCompression = uniform(0.0); // 0 = fluffy mound, 1 = smooth compacted puck
  const mat = new MeshStandardNodeMaterial();

  const scale = mix(float(145.0), float(52.0), grindCoarseness);
  const g1 = noise2D(uv().mul(scale));
  const g2 = noise2D(uv().mul(scale.mul(2.4)).add(vec2(13.7, 7.3)));
  const g3 = noise2D(uv().mul(scale.mul(5.1)).add(vec2(4.1, 19.2)));
  const grain = g1.mul(0.5).add(g2.mul(0.32)).add(g3.mul(0.18));

  // Deep espresso roast (linear RGB — stays rich dark brown under WebGPU HDRI)
  const crevice = vec3(0.008, 0.0032, 0.0012);
  const darkRoast = vec3(0.022, 0.0095, 0.0038);
  const roastedFleck = vec3(0.056, 0.026, 0.0105);

  const midCol = mix(crevice, darkRoast, smoothstep(0.18, 0.58, grain));
  const col = mix(midCol, roastedFleck, smoothstep(0.66, 0.94, grain));

  mat.colorNode = col.mul(mix(float(1.0), float(0.78), tampCompression));
  mat.roughnessNode = mix(float(0.92).add(grain.mul(0.07)), float(0.64), tampCompression);
  mat.metalnessNode = float(0.01);

  return { material: mat, grindCoarseness, tampCompression };
}

/**
 * Glossy dark-roast whole coffee bean material (satin coffee-oil sheen).
 */
export function createRoastedBeanMaterial(): MeshPhysicalNodeMaterial {
  const mat = new MeshPhysicalNodeMaterial();
  const micro = noise2D(uv().mul(34.0));
  const deepBean = vec3(0.022, 0.0085, 0.003);
  const warmBean = vec3(0.058, 0.024, 0.0085);
  mat.colorNode = mix(deepBean, warmBean, micro);
  mat.metalnessNode = float(0.02);
  mat.roughnessNode = float(0.36).add(micro.mul(0.16));
  mat.clearcoat = 0.35;
  mat.clearcoatRoughness = 0.28;
  return mat;
}

/**
 * Powder-coated matte black aluminum for Fellow-style canister & single-dose grinder.
 */
export function createMatteBlackBodyMaterial(): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial();
  const stipple = noise2D(uv().mul(220.0));
  mat.colorNode = vec3(0.024, 0.024, 0.027).add(stipple.mul(0.008));
  mat.metalnessNode = float(0.22);
  mat.roughnessNode = float(0.68).add(stipple.mul(0.1));
  return mat;
}

/**
 * Smoked tinted glass for the airtight coffee bean vacuum canister.
 */
export function createSmokedGlassMaterial(): MeshPhysicalNodeMaterial {
  const mat = new MeshPhysicalNodeMaterial();
  mat.color = new THREE.Color(0x52463c);
  mat.transparent = true;
  mat.opacity = 0.36;
  mat.roughness = 0.08;
  mat.metalness = 0.05;
  mat.clearcoat = 0.9;
  mat.clearcoatRoughness = 0.05;
  mat.depthWrite = false;
  return mat;
}

/**
 * Warm matte stoneware ceramic for the single-dose weighing cup.
 */
export function createMatteCeramicMaterial(): MeshPhysicalNodeMaterial {
  const mat = new MeshPhysicalNodeMaterial();
  const speckle = noise2D(uv().mul(160.0));
  mat.colorNode = mix(vec3(0.13, 0.12, 0.115), vec3(0.18, 0.165, 0.155), speckle);
  mat.metalnessNode = float(0.02);
  mat.roughnessNode = float(0.46).add(speckle.mul(0.1));
  mat.clearcoat = 0.2;
  mat.clearcoatRoughness = 0.35;
  return mat;
}

/**
 * Dark matte charcoal silicone tamping mat.
 */
export function createSiliconeMatMaterial(): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial();
  const micro = noise2D(uv().mul(180.0));
  mat.colorNode = vec3(0.018, 0.018, 0.02).add(micro.mul(0.006));
  mat.metalnessNode = float(0.0);
  mat.roughnessNode = float(0.92);
  return mat;
}

/**
 * Warm matte ceramic (optional / café bar counter under the drip tray).
 */
export function createWarmWoodCounterMaterial(): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial();
  const p = uv().mul(vec2(10.0, 32.0));
  const n = noise2D(p);
  const streak = sin(p.x.mul(3.5).add(n.mul(3.2))).mul(0.5).add(0.5);
  mat.colorNode = mix(vec3(0.11, 0.068, 0.042), vec3(0.18, 0.115, 0.072), streak);
  mat.roughnessNode = float(0.46).add(n.mul(0.12));
  mat.metalnessNode = float(0.03);
  return mat;
}

// Re-export cos so TS noUnusedLocals stays happy if extended
export { cos };
