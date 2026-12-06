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
  anisotropy?: number;
  anisotropyRotation?: number;
  envMapIntensity?: number;
}): MeshPhysicalNodeMaterial {
  const mat = new MeshPhysicalNodeMaterial();
  const baseColor = new THREE.Color(options?.tint ?? 0xd4d2ce);
  const baseRough = Math.max(0.14, options?.baseRoughness ?? 0.26);
  const sx = options?.streakScaleX ?? 180.0;
  const sy = options?.streakScaleY ?? 14.0;

  const grain = noise2D(vec2(uv().x.mul(sx), uv().y.mul(sy)));
  const fineGrain = noise2D(vec2(uv().x.mul(sx * 2.3), uv().y.mul(sy * 1.5)));
  const smudge = noise2D(uv().mul(6.5));
  const brushed = grain.mul(0.65).add(fineGrain.mul(0.35));

  mat.colorNode = vec3(baseColor.r, baseColor.g, baseColor.b).mul(
    float(0.92).add(brushed.mul(0.14)),
  );
  mat.metalnessNode = float(0.94);
  mat.roughnessNode = clamp(
    float(baseRough).add(brushed.sub(0.5).mul(0.14)).add(smudge.sub(0.5).mul(0.06)),
    0.12,
    0.58,
  );
  // Default anisotropy = 0 so non-indexed RoundedBoxGeometry never triggers WebGPU computeTangents errors;
  // stretched procedural brush grain + clearcoat deliver crisp brushed highlights without tangent hazards.
  mat.anisotropy = options?.anisotropy ?? 0.0;
  mat.anisotropyRotation = options?.anisotropyRotation ?? 0;
  mat.clearcoat = 0.14;
  mat.clearcoatRoughness = 0.24;
  if (options?.envMapIntensity !== undefined) {
    mat.envMapIntensity = options.envMapIntensity;
  }
  return mat;
}

/**
 * Mirror-polished chrome for E61 group head & portafilter collar.
 * Roughness floor >= 0.09 with subtle fingerprint/micro-breakup prevents WebGPU HalfFloat fireflies.
 */
export function createChromeMaterial(): MeshPhysicalNodeMaterial {
  const mat = new MeshPhysicalNodeMaterial();
  const micro = noise2D(uv().mul(90.0));
  const smudge = noise2D(uv().mul(5.5));
  mat.colorNode = vec3(0.93, 0.92, 0.90);
  mat.metalnessNode = float(0.98);
  mat.roughnessNode = clamp(float(0.092).add(micro.mul(0.025)).add(smudge.mul(0.055)), 0.09, 0.22);
  mat.clearcoat = 0.28;
  mat.clearcoatRoughness = 0.09;
  return mat;
}

/**
 * Isotropic polished stainless steel for thin needles/spouts (no anisotropy -> zero tangent NaN risk).
 */
export function createPolishedNeedleMaterial(): MeshPhysicalNodeMaterial {
  const mat = new MeshPhysicalNodeMaterial();
  mat.colorNode = vec3(0.88, 0.87, 0.85);
  mat.metalnessNode = float(0.96);
  mat.roughnessNode = float(0.15);
  mat.clearcoat = 0.15;
  mat.clearcoatRoughness = 0.14;
  return mat;
}

/**
 * Matte-black anodized aluminum with subtle diamond knurling for the Subminimal Flick WDT pen.
 */
export function createFlickAnodizedMaterial(): MeshPhysicalNodeMaterial {
  const mat = new MeshPhysicalNodeMaterial();
  const micro = noise2D(uv().mul(200.0));
  // Subtle diamond-knurl micro-pattern along the mid-grip band (v in 0.25..0.68)
  const inGrip = smoothstep(0.22, 0.28, uv().y).mul(smoothstep(0.72, 0.66, uv().y));
  const knurl = sin(uv().x.mul(180.0))
    .mul(sin(uv().y.mul(95.0)))
    .mul(0.5)
    .add(0.5)
    .mul(inGrip);
  mat.colorNode = vec3(0.032, 0.032, 0.036).add(knurl.mul(0.018)).add(micro.mul(0.006));
  mat.metalnessNode = float(0.58);
  mat.roughnessNode = clamp(float(0.42).add(knurl.mul(0.14)).add(micro.mul(0.06)), 0.32, 0.68);
  mat.clearcoat = 0.12;
  mat.clearcoatRoughness = 0.36;
  return mat;
}

/**
 * Dark satin anodized metal for machine accents and scale housing.
 */
export function createAnodizedBlackMaterial(): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial();
  const micro = noise2D(uv().mul(140.0));
  const smudge = noise2D(uv().mul(7.0));
  mat.colorNode = vec3(0.055, 0.054, 0.058).add(micro.mul(0.012));
  mat.metalnessNode = float(0.38);
  mat.roughnessNode = clamp(float(0.52).add(micro.mul(0.1)).add(smudge.mul(0.06)), 0.42, 0.72);
  return mat;
}

/**
 * Turned American walnut handle with high-frequency flowing wood grain and satin oil finish.
 */
export function createWalnutMaterial(): MeshPhysicalNodeMaterial {
  const mat = new MeshPhysicalNodeMaterial();
  const p = positionLocal.mul(vec3(48.0, 48.0, 11.0));
  const warp = noise2D(vec2(p.x.mul(0.65), p.z.mul(0.42))).mul(2.8);
  const rings = sin(length(vec2(p.x, p.y)).mul(3.4).add(warp)).mul(0.5).add(0.5);
  const pore = noise2D(vec2(p.x.mul(12.0), p.z.mul(2.4)));
  const finePore = noise2D(vec2(p.x.mul(28.0), p.z.mul(5.5)));

  const lightWood = vec3(0.24, 0.125, 0.062);
  const darkWood = vec3(0.062, 0.028, 0.012);
  mat.colorNode = mix(darkWood, lightWood, rings.mul(0.72).add(pore.mul(0.18)).add(finePore.mul(0.1)));
  mat.metalnessNode = float(0.01);
  mat.roughnessNode = clamp(float(0.38).add(pore.mul(0.16)).add(finePore.mul(0.08)), 0.3, 0.68);
  mat.clearcoat = 0.22;
  mat.clearcoatRoughness = 0.4;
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
/**
 * Crystal-clear double-walled / flared espresso glass.
 * Uses physical clearcoat transparency without WebGPU transmission backdrop copy
 * (eliminates rgba16float/bgra8unorm copyFramebufferToTexture errors and saves a full pass on mobile).
 */
export function createEspressoGlassMaterial(): MeshPhysicalNodeMaterial {
  const mat = new MeshPhysicalNodeMaterial();
  mat.color = new THREE.Color(0xffffff);
  mat.opacity = 0.11;
  mat.transparent = true;
  mat.depthWrite = false;
  mat.ior = 1.5;
  mat.roughness = 0.04;
  mat.metalness = 0.0;
  mat.envMapIntensity = 1.6;
  mat.clearcoat = 1.0;
  mat.clearcoatRoughness = 0.04;
  mat.side = THREE.FrontSide;
  return mat;
}

/**
 * Soft contact shadow disc placed under round counter objects (glass, canister, dosing cup).
 */
export function createContactShadowMaterial(opacity = 0.68): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial();
  const d = length(uv().sub(vec2(0.5, 0.5)).mul(2.0));
  const alpha = smoothstep(1.0, 0.22, d).mul(opacity);
  mat.colorNode = vec3(0.008, 0.006, 0.005);
  mat.opacityNode = alpha;
  mat.transparent = true;
  mat.roughnessNode = float(1.0);
  mat.metalnessNode = float(0.0);
  mat.depthWrite = false;
  return mat;
}

/**
 * Soft rounded-rect contact shadow decal placed under rectangular bar equipment (scales, grinder, knock box, machine).
 */
export function createRectContactShadowMaterial(opacity = 0.62): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial();
  const p = uv().sub(vec2(0.5, 0.5)).mul(2.0);
  const edge = p.abs().sub(vec2(0.72, 0.72)).max(0.0);
  const dist = length(edge);
  const alpha = smoothstep(0.32, 0.0, dist).mul(opacity);
  mat.colorNode = vec3(0.008, 0.006, 0.005);
  mat.opacityNode = alpha;
  mat.transparent = true;
  mat.roughnessNode = float(1.0);
  mat.metalnessNode = float(0.0);
  mat.depthWrite = false;
  return mat;
}

/**
 * Roasted coffee grounds material with deep espresso-roast granular micro-texture.
 * Transitions smoothly from crumbly/clumpy (smoothness=0) to velvety combed espresso (smoothness=1).
 */
export function createCoffeeGroundsMaterial() {
  const grindCoarseness = uniform(0.45); // 0 = ultra-fine, 1 = coarse
  const tampCompression = uniform(0.0); // 0 = fluffy mound, 1 = smooth compacted puck
  const smoothness = uniform(0.0); // 0 = clumpy, 1 = velvety silky WDT bed
  const mat = new MeshPhysicalNodeMaterial();

  const centered = uv().sub(vec2(0.5, 0.5)).mul(2.0);
  const r = length(centered);
  const scale = mix(float(165.0), float(58.0), grindCoarseness);
  const g1 = noise2D(uv().mul(scale));
  const g2 = noise2D(uv().mul(scale.mul(2.4)).add(vec2(13.7, 7.3)));
  const g3 = noise2D(uv().mul(scale.mul(5.1)).add(vec2(4.1, 19.2)));
  const coarseGrain = g1.mul(0.5).add(g2.mul(0.32)).add(g3.mul(0.18));
  const fineVelvet = g2.mul(0.45).add(g3.mul(0.55));
  const grain = mix(coarseGrain, fineVelvet, smoothness.mul(0.82));

  // Subtle concentric WDT rake micro-lines that emerge during distribution and vanish on tamp
  const rake = sin(r.mul(46.0).add(g1.mul(1.8)))
    .mul(0.5)
    .add(0.5)
    .mul(smoothness)
    .mul(float(1.0).sub(tampCompression))
    .mul(0.08);

  // Deep espresso roast (linear RGB — stays rich dark brown under WebGPU HDRI)
  const crevice = vec3(0.007, 0.0028, 0.001);
  const darkRoast = vec3(0.021, 0.009, 0.0036);
  const velvetyRoast = vec3(0.032, 0.0145, 0.0058);
  const roastedFleck = vec3(0.052, 0.024, 0.0095);

  const midCol = mix(crevice, mix(darkRoast, velvetyRoast, smoothness), smoothstep(0.16, 0.56, grain));
  const col = mix(midCol, roastedFleck, smoothstep(0.68, 0.95, grain).mul(float(1.0).sub(smoothness.mul(0.45))));

  mat.colorNode = col.mul(float(1.0).add(rake)).mul(mix(float(1.0), float(0.8), tampCompression));
  mat.roughnessNode = mix(
    mix(float(0.95), float(0.86), smoothness).add(grain.mul(0.04)),
    float(0.62),
    tampCompression,
  );
  mat.metalnessNode = float(0.0);
  mat.sheen = 0.35;
  mat.sheenRoughness = 0.72;
  mat.sheenColor = new THREE.Color(0x523018);

  return { material: mat, grindCoarseness, tampCompression, smoothness };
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
  const p = uv().mul(vec2(18.0, 48.0));
  const n1 = noise2D(p);
  const n2 = noise2D(p.mul(3.2).add(vec2(5.1, 11.4)));
  const plankIndex = floor(uv().y.mul(8.0));
  const plankShade = hash21(vec2(plankIndex, 1.7)).mul(0.18);
  const streak = sin(p.x.mul(2.8).add(n1.mul(3.6)).add(plankIndex.mul(1.7))).mul(0.5).add(0.5);
  const seam = smoothstep(0.02, 0.06, fract(uv().y.mul(8.0))).mul(
    smoothstep(0.02, 0.06, float(1.0).sub(fract(uv().y.mul(8.0)))),
  );
  const baseCol = mix(vec3(0.085, 0.048, 0.028), vec3(0.155, 0.095, 0.056), streak.mul(0.72).add(n2.mul(0.28)));
  mat.colorNode = baseCol.mul(float(0.86).add(plankShade)).mul(float(0.72).add(seam.mul(0.28)));
  mat.roughnessNode = clamp(float(0.42).add(n1.mul(0.16)).add(n2.mul(0.08)), 0.34, 0.68);
  mat.metalnessNode = float(0.02);
  return mat;
}

// Re-export cos so TS noUnusedLocals stays happy if extended
export { cos };
