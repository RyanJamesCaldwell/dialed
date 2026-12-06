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
  normalView,
  positionViewDirection,
  pow,
  texture,
} from 'three/tsl';

/**
 * Portable inverse smoothstep: returns 1 when x <= lo and 0 when x >= hi.
 * Avoids reversed smoothstep(hi, lo, x) which is undefined in WebGL2 / GLSL.
 */
export function invSmoothstep(hi: any, lo: any, x: any) {
  return float(1.0).sub(smoothstep(lo, hi, x));
}

// Deterministic hash for CPU tile generation (periodic integer coordinates)
function tileHash(ix: number, iy: number, px: number, py: number, seed: number): number {
  const x = ((ix % px) + px) % px;
  const y = ((iy % py) + py) % py;
  const n = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453123;
  return n - Math.floor(n);
}

// Seamless periodic 2D value noise on [0, 1) x [0, 1)
function tileValueNoise(u: number, v: number, px: number, py: number, seed: number): number {
  const fx = u * px;
  const fy = v * py;
  const ix = Math.floor(fx);
  const iy = Math.floor(fy);
  const tx = fx - ix;
  const ty = fy - iy;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);
  const a = tileHash(ix, iy, px, py, seed);
  const b = tileHash(ix + 1, iy, px, py, seed);
  const c = tileHash(ix, iy + 1, px, py, seed);
  const d = tileHash(ix + 1, iy + 1, px, py, seed);
  return (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
}

let sharedSurfaceTile: THREE.DataTexture | null = null;

/**
 * Shared mipmapped 256×256 RGBA8 procedural surface imperfection tile.
 * - R: subtle roughness variation
 * - G: fine micro-cavity / grain
 * - B: subtle touch smudges / fingerprints (2–4% roughness modulation)
 * - A: fine directional brushed grain
 */
export function getSharedSurfaceTile(): THREE.DataTexture {
  if (sharedSurfaceTile) return sharedSurfaceTile;

  const size = 256;
  const data = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;

      // R: mid-frequency roughness variation
      const rVal =
        tileValueNoise(u, v, 4, 4, 1.1) * 0.5 +
        tileValueNoise(u, v, 8, 8, 2.3) * 0.32 +
        tileValueNoise(u, v, 16, 16, 3.7) * 0.18;

      // G: fine micro-cavity / grain
      const gVal =
        tileValueNoise(u, v, 32, 32, 4.9) * 0.45 +
        tileValueNoise(u, v, 64, 64, 6.1) * 0.35 +
        tileValueNoise(u, v, 128, 128, 7.3) * 0.2;

      // B: low-frequency soft touch smudges & subtle fingerprint ridges
      const smudgeBase =
        tileValueNoise(u, v, 2, 2, 8.5) * 0.62 +
        tileValueNoise(u, v, 4, 4, 9.7) * 0.38;
      const ridgeAngle = (u + smudgeBase * 0.25) * Math.PI * 16.0;
      const ridge = 0.5 + 0.5 * Math.sin(ridgeAngle + v * Math.PI * 12.0);
      const smudgeMask = Math.max(0, Math.min(1, (smudgeBase - 0.38) / 0.35));
      const bVal = 0.5 + (smudgeBase - 0.5) * 0.65 + (ridge - 0.5) * 0.18 * smudgeMask;

      // A: fine directional brushed grain (long streaks along U, fine tracks across V)
      const brush1 = tileValueNoise(u, v, 4, 48, 11.2);
      const brush2 = tileValueNoise(u, v, 8, 96, 13.4);
      const brush3 = tileValueNoise(u, v, 2, 24, 15.8);
      const aVal = brush1 * 0.48 + brush2 * 0.34 + brush3 * 0.18;

      const idx = (y * size + x) * 4;
      data[idx] = Math.round(Math.max(0, Math.min(1, rVal)) * 255);
      data[idx + 1] = Math.round(Math.max(0, Math.min(1, gVal)) * 255);
      data[idx + 2] = Math.round(Math.max(0, Math.min(1, bVal)) * 255);
      data[idx + 3] = Math.round(Math.max(0, Math.min(1, aVal)) * 255);
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;

  sharedSurfaceTile = tex;
  return tex;
}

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
 * Brushed stainless steel with fine directional grain and mipmapped surface imperfections.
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
  const sx = (options?.streakScaleX ?? 180.0) / 60.0;
  const sy = (options?.streakScaleY ?? 14.0) / 14.0;

  const tile = getSharedSurfaceTile();
  // Swap UV axes when streakScaleX > streakScaleY so the tile's directional A-channel streaks align
  const brushUV = vec2(uv().y.mul(sy * 1.4), uv().x.mul(sx * 1.2));
  const brushSample = texture(tile, brushUV);
  const macroSample = texture(tile, uv().mul(2.4));

  const brushed = brushSample.a.mul(0.75).add(brushSample.g.mul(0.25));
  const roughVar = macroSample.r.sub(0.5).mul(0.05);
  const smudge = macroSample.b.sub(0.5).mul(0.04); // subtle 2–4% touch smudge modulation

  mat.colorNode = vec3(baseColor.r, baseColor.g, baseColor.b).mul(
    float(0.93).add(brushed.mul(0.12)),
  );
  mat.metalnessNode = float(0.94);
  mat.roughnessNode = clamp(
    float(baseRough).add(brushed.sub(0.5).mul(0.11)).add(roughVar).add(smudge),
    0.12,
    0.58,
  );
  // Default anisotropy = 0 so non-indexed RoundedBoxGeometry never triggers WebGPU computeTangents errors;
  // mipmapped directional brush grain + clearcoat deliver crisp brushed highlights without tangent hazards.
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
 * Roughness floor >= 0.09 with mipmapped fingerprint/micro-breakup prevents WebGPU HalfFloat fireflies.
 */
export function createChromeMaterial(): MeshPhysicalNodeMaterial {
  const mat = new MeshPhysicalNodeMaterial();
  const tile = getSharedSurfaceTile();
  const fine = texture(tile, uv().mul(4.0));
  const macro = texture(tile, uv().mul(1.8));
  const micro = fine.g.mul(0.018);
  const roughVar = macro.r.mul(0.02);
  const smudge = macro.b.sub(0.5).mul(0.036); // subtle ~3.6% fingerprint modulation

  mat.colorNode = vec3(0.93, 0.92, 0.90);
  mat.metalnessNode = float(0.98);
  mat.roughnessNode = clamp(float(0.098).add(micro).add(roughVar).add(smudge), 0.09, 0.22);
  mat.clearcoat = 0.28;
  mat.clearcoatRoughness = 0.09;
  return mat;
}

/**
 * Isotropic polished stainless steel for thin needles/spouts (no anisotropy -> zero tangent NaN risk).
 */
export function createPolishedNeedleMaterial(): MeshPhysicalNodeMaterial {
  const mat = new MeshPhysicalNodeMaterial();
  const tile = getSharedSurfaceTile();
  const s = texture(tile, uv().mul(2.5));
  mat.colorNode = vec3(0.88, 0.87, 0.85);
  mat.metalnessNode = float(0.96);
  mat.roughnessNode = clamp(float(0.15).add(s.r.sub(0.5).mul(0.025)), 0.12, 0.22);
  mat.clearcoat = 0.15;
  mat.clearcoatRoughness = 0.14;
  return mat;
}

/**
 * Matte-black anodized aluminum with subtle diamond knurling for the Subminimal Flick WDT pen.
 */
export function createFlickAnodizedMaterial(): MeshPhysicalNodeMaterial {
  const mat = new MeshPhysicalNodeMaterial();
  const tile = getSharedSurfaceTile();
  const micro = texture(tile, uv().mul(5.0)).g;
  // Subtle diamond-knurl micro-pattern along the mid-grip band (v in 0.25..0.68)
  const inGrip = smoothstep(0.22, 0.28, uv().y).mul(invSmoothstep(0.72, 0.66, uv().y));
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
  const tile = getSharedSurfaceTile();
  const fine = texture(tile, uv().mul(4.5));
  const macro = texture(tile, uv().mul(2.0));
  const micro = fine.g;
  const smudge = macro.b.sub(0.5).mul(0.04); // 2–4% touch smudge modulation
  mat.colorNode = vec3(0.055, 0.054, 0.058).add(micro.mul(0.01));
  mat.metalnessNode = float(0.38);
  mat.roughnessNode = clamp(
    float(0.52).add(micro.sub(0.5).mul(0.07)).add(macro.r.sub(0.5).mul(0.04)).add(smudge),
    0.42,
    0.72,
  );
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
  const inZone = invSmoothstep(0.86, 0.80, r);
  const holeMask = invSmoothstep(0.29, 0.20, holeDist).mul(inZone);

  const tile = getSharedSurfaceTile();
  const brushed = texture(tile, vec2(centered.y.mul(1.8), centered.x.mul(3.6))).a;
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
 * Crystal-clear double-walled / flared espresso glass.
 * Uses dark base color + Fresnel-driven opacity + premultipliedAlpha so studio specular reflections
 * sparkle on the rim and walls without putting a milky white haze over the dark espresso behind it.
 */
export function createEspressoGlassMaterial(): MeshPhysicalNodeMaterial {
  const mat = new MeshPhysicalNodeMaterial();
  const tile = getSharedSurfaceTile();
  const smudgeSample = texture(tile, uv().mul(vec2(2.2, 1.6)));
  const smudge = smudgeSample.b.sub(0.5).mul(0.035); // subtle 2–3.5% touch smudge modulation
  const microRough = smudgeSample.r.sub(0.5).mul(0.014);

  const ndotv = clamp(dot(normalView, positionViewDirection).abs(), 0.0, 1.0);
  const fresnel = pow(float(1.0).sub(ndotv), float(3.0));

  mat.color = new THREE.Color(0x0a0d11);
  mat.opacityNode = mix(float(0.035), float(0.42), fresnel);
  mat.transparent = true;
  mat.premultipliedAlpha = true;
  mat.depthWrite = false;
  mat.ior = 1.5;
  mat.roughnessNode = clamp(float(0.042).add(smudge).add(microRough), 0.028, 0.085);
  mat.metalness = 0.0;
  mat.envMapIntensity = 1.75;
  mat.clearcoat = 1.0;
  mat.clearcoatRoughness = 0.035;
  mat.side = THREE.FrontSide;
  return mat;
}

/**
 * Soft contact shadow disc placed under round counter objects (glass, canister, dosing cup).
 */
export function createContactShadowMaterial(opacity = 0.68): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial();
  const d = length(uv().sub(vec2(0.5, 0.5)).mul(2.0));
  const alpha = invSmoothstep(1.0, 0.22, d).mul(opacity);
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
  const alpha = invSmoothstep(0.32, 0.0, dist).mul(opacity);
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
  const tile = getSharedSurfaceTile();
  const fine = texture(tile, uv().mul(6.0));
  const macro = texture(tile, uv().mul(2.0));
  const stipple = fine.g;
  const smudge = macro.b.sub(0.5).mul(0.035);
  mat.colorNode = vec3(0.024, 0.024, 0.027).add(stipple.mul(0.008));
  mat.metalnessNode = float(0.22);
  mat.roughnessNode = clamp(float(0.68).add(stipple.sub(0.5).mul(0.08)).add(smudge), 0.56, 0.82);
  return mat;
}

/**
 * Smoked tinted glass for the airtight coffee bean vacuum canister.
 * Dark smoked tint with crisp Fresnel rim reflections and premultiplied alpha.
 */
export function createSmokedGlassMaterial(): MeshPhysicalNodeMaterial {
  const mat = new MeshPhysicalNodeMaterial();
  const tile = getSharedSurfaceTile();
  const smudge = texture(tile, uv().mul(2.0)).b.sub(0.5).mul(0.025);

  const ndotv = clamp(dot(normalView, positionViewDirection).abs(), 0.0, 1.0);
  const fresnel = pow(float(1.0).sub(ndotv), float(2.6));

  mat.color = new THREE.Color(0x16110e);
  mat.transparent = true;
  mat.premultipliedAlpha = true;
  mat.opacityNode = mix(float(0.24), float(0.68), fresnel);
  mat.roughnessNode = clamp(float(0.055).add(smudge), 0.035, 0.11);
  mat.metalness = 0.04;
  mat.ior = 1.52;
  mat.envMapIntensity = 1.65;
  mat.clearcoat = 1.0;
  mat.clearcoatRoughness = 0.035;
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
 * American walnut café bar counter with physical meter-scale plank & grain coordinates
 * (avoids RoundedBoxGeometry normalized UV stretching across the 1.95m × 0.84m × 0.045m slab).
 */
export function createWarmWoodCounterMaterial(): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial();
  const tile = getSharedSurfaceTile();

  // Physical local-space coordinates (meters): X runs along the 1.95m bar, Z across the 0.84m depth
  // Blend Y slightly into cross-plank axis so the beveled front edge shows realistic end/edge grain
  const along = positionLocal.x;
  const across = positionLocal.z.add(positionLocal.y.mul(0.75));

  // ~11.5cm wide butcher-block walnut planks
  const plankCoord = across.mul(8.6);
  const plankIndex = floor(plankCoord);
  const plankFrac = fract(plankCoord);
  const plankSeed = hash21(vec2(plankIndex, 1.7));
  const plankShade = plankSeed.mul(0.16);

  // Flowing longitudinal walnut grain at realistic meter scale (zero UV stretch)
  const grainCoord = vec2(along.mul(2.4).add(plankSeed.mul(13.0)), across.mul(18.0));
  const warp = noise2D(vec2(along.mul(1.8).add(plankSeed.mul(7.0)), across.mul(6.5))).mul(2.4);
  const grainWave = sin(across.mul(52.0).add(warp).add(plankIndex.mul(2.1))).mul(0.5).add(0.5);
  const fineGrain = texture(tile, vec2(along.mul(1.2), across.mul(4.8))).a;
  // Finer 1–3 mm horizontal wood pore grain (longitudinal open walnut vessels)
  const finePoreStreak = noise2D(
    vec2(along.mul(18.0).add(plankSeed.mul(23.0)), across.mul(420.0).add(warp.mul(6.0))),
  );
  const microPoreFiber = texture(tile, vec2(along.mul(3.5).add(plankSeed.mul(5.0)), across.mul(24.0))).a;
  const surfaceWear = texture(tile, vec2(along.mul(1.4), across.mul(1.4)));
  const pore = noise2D(grainCoord.mul(vec2(1.5, 2.2)));

  // Crisp subtle plank joinery seam
  const seam = smoothstep(0.012, 0.038, plankFrac).mul(
    smoothstep(0.012, 0.038, float(1.0).sub(plankFrac)),
  );

  const deepWalnut = vec3(0.052, 0.026, 0.013);
  const warmWalnut = vec3(0.128, 0.072, 0.038);
  const woodPattern = grainWave
    .mul(0.46)
    .add(fineGrain.mul(0.22))
    .add(pore.mul(0.14))
    .add(microPoreFiber.mul(0.18));
  const poreDarken = float(1.0).sub(invSmoothstep(0.28, 0.08, finePoreStreak).mul(0.24));
  const baseCol = mix(deepWalnut, warmWalnut, woodPattern).mul(poreDarken);

  mat.colorNode = baseCol
    .mul(float(0.86).add(plankShade))
    .mul(float(0.74).add(seam.mul(0.26)));
  mat.roughnessNode = clamp(
    float(0.58)
      .add(pore.sub(0.5).mul(0.10))
      .add(finePoreStreak.sub(0.5).mul(0.07))
      .add(surfaceWear.r.sub(0.5).mul(0.05))
      .add(surfaceWear.b.sub(0.5).mul(0.04)),
    0.46,
    0.76,
  );
  mat.metalnessNode = float(0.02);
  mat.envMapIntensity = 0.35;
  return mat;
}

// Re-export cos so TS noUnusedLocals stays happy if extended
export { cos };
