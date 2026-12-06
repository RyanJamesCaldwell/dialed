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
  atan,
  clamp,
  uniform,
  positionLocal,
  normalView,
  positionViewDirection,
  pow,
  texture,
} from 'three/tsl';
import type { ShotState } from '../sim/extraction';
import { getSharedSurfaceTile, invSmoothstep } from './materials';

const hash21 = Fn(([p]: [any]) => {
  const p3 = fract(p.mul(vec2(127.1, 311.7)));
  const d = dot(p3, p3.add(19.19));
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

const fbm = Fn(([p]: [any]) => {
  const v1 = noise2D(p).mul(0.55);
  const v2 = noise2D(p.mul(2.15).add(vec2(5.2, 1.3))).mul(0.3);
  const v3 = noise2D(p.mul(4.4).add(vec2(1.7, 9.2))).mul(0.15);
  return v1.add(v2).add(v3);
});

// Exact borosilicate glass inner lathe profile matching EspressoScene.buildScaleAndCup()
// CUP_BASE_Y = 0.0172, CUP_HEIGHT = 0.056, BASKET_BOTTOM_Y = 0.118
// cupMesh.position.y = 0.0008 relative to cupGroup -> originY = 0.0180
const CUP_BASE_Y = 0.0172;
const CUP_HEIGHT = 0.056;
const BASKET_BOTTOM_Y = 0.118;
const CUP_ORIGIN_Y = CUP_BASE_Y + 0.0008;
const CUP_INNER_FLOOR_Y = 0.0095; // thick glass base interior center (9.5 mm)
const CUP_INNER_CURVE_Y = 0.0105; // r = 0.0195
const CUP_INNER_WALL_LOW_Y = 0.014; // r = 0.0238
const CUP_INNER_WALL_TOP_Y = CUP_HEIGHT - 0.002; // 0.0540, r = 0.0268
const CUP_OUTER_LOW_Y = 0.002; // r = 0.0245
const CUP_OUTER_MID_Y = 0.012; // r = 0.0265
const CUP_OUTER_TOP_Y = CUP_HEIGHT - 0.004; // 0.0520, r = 0.0298
const GLASS_EPSILON = 0.0003; // 0.3 mm anti-z-fighting epsilon (no visible air gap)
const OPTICAL_INSET = 0.00045; // 0.45 mm inside outer glass wall for optical liquid-fill magnification
const MENISCUS_HEIGHT = 0.0014; // 1.4 mm concave capillary lip where liquid meets glass

/**
 * Computes exact inner glass radius (in meters) at a given height above the cup mesh origin,
 * minus the 0.3mm anti-z-fighting epsilon.
 */
function cupInnerRadiusAt(localY: number): number {
  const seg1 = Math.max(0, Math.min(1, (localY - CUP_INNER_FLOOR_Y) / (CUP_INNER_CURVE_Y - CUP_INNER_FLOOR_Y))) * 0.0195;
  const seg2 = Math.max(0, Math.min(1, (localY - CUP_INNER_CURVE_Y) / (CUP_INNER_WALL_LOW_Y - CUP_INNER_CURVE_Y))) * (0.0238 - 0.0195);
  const seg3 = Math.max(0, Math.min(1, (localY - CUP_INNER_WALL_LOW_Y) / (CUP_INNER_WALL_TOP_Y - CUP_INNER_WALL_LOW_Y))) * (0.0268 - 0.0238);
  return Math.max(0.0005, seg1 + seg2 + seg3 - GLASS_EPSILON);
}

/**
 * Builds a subdivided polar unit disc in XZ (facing +Y) with centered [0..1] UVs
 * so vertex shaders can shape a smooth concave meniscus lip without center pinching.
 */
function createPolarDiscGeometry(radialSegments = 56, rings = 14): THREE.BufferGeometry {
  const positions: number[] = [0, 0, 0];
  const normals: number[] = [0, 1, 0];
  const uvs: number[] = [0.5, 0.5];
  const indices: number[] = [];

  for (let ri = 1; ri <= rings; ri++) {
    // Concentrate rings slightly toward the outer meniscus edge
    const t = ri / rings;
    const r = Math.pow(t, 0.85);
    for (let si = 0; si < radialSegments; si++) {
      const a = (si / radialSegments) * Math.PI * 2;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      positions.push(x, 0, z);
      normals.push(0, 1, 0);
      uvs.push(0.5 + x * 0.5, 0.5 + z * 0.5);
    }
  }

  // Inner fan
  for (let si = 0; si < radialSegments; si++) {
    const next = (si + 1) % radialSegments;
    indices.push(0, 1 + next, 1 + si);
  }
  // Outer rings
  for (let ri = 1; ri < rings; ri++) {
    const ringStart = 1 + (ri - 1) * radialSegments;
    const nextRingStart = 1 + ri * radialSegments;
    for (let si = 0; si < radialSegments; si++) {
      const next = (si + 1) % radialSegments;
      const a = ringStart + si;
      const b = ringStart + next;
      const c = nextRingStart + si;
      const d = nextRingStart + next;
      indices.push(a, b, d);
      indices.push(a, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/**
 * Precision perforated basket underside material with per-hole pre-infusion spotting.
 * Each hex-grid perforation has a hashed saturation threshold biased by `distributionEvenness`
 * so dark espresso spots emerge hole-by-hole before beads coalesce into the honey cone.
 */
export function createBasketFloorMaterial() {
  const uSaturation = uniform(0.0);
  const uDistributionEvenness = uniform(0.9);
  const uColorProgress = uniform(0.2);
  const uChannelAngle = uniform(Math.PI);

  const mat = new MeshPhysicalNodeMaterial();
  const tile = getSharedSurfaceTile();

  const centered = uv().sub(vec2(0.5, 0.5)).mul(2.0);
  const r = length(centered);
  const theta = atan(centered.y, centered.x);

  const gridScale = float(28.0);
  const gPos = centered.mul(gridScale);
  const row = floor(gPos.y);
  const shiftedX = gPos.x.add(fract(row.mul(0.5)));
  const cellId = vec2(floor(shiftedX), row);
  const cell = fract(vec2(shiftedX, gPos.y)).sub(vec2(0.5, 0.5));
  const holeDist = length(cell);

  const inZone = invSmoothstep(0.86, 0.80, r);
  const holeMask = invSmoothstep(0.29, 0.20, holeDist).mul(inZone);

  // Per-hole hashed saturation threshold biased by puck distribution evenness
  const holeHash = hash21(cellId);
  const unevenness = clamp(float(1.0).sub(uDistributionEvenness), 0.0, 1.0);
  const patchBias = noise2D(centered.mul(2.2).add(vec2(cos(uChannelAngle), sin(uChannelAngle)))).mul(unevenness).mul(0.32);
  const angleBias = cos(theta.sub(uChannelAngle)).mul(-0.14).add(0.14).mul(unevenness);
  const spread = mix(float(0.16), float(0.46), unevenness);
  const holeThreshold = float(0.08).add(r.mul(0.12)).add(holeHash.mul(spread)).add(patchBias).add(angleBias);
  const holeSpotted = smoothstep(holeThreshold, holeThreshold.add(0.11), uSaturation).mul(inZone);

  const brushed = texture(tile, vec2(centered.y.mul(1.8), centered.x.mul(3.6))).a;
  const steelColor = vec3(0.76, 0.74, 0.71).mul(float(0.92).add(brushed.mul(0.12)));
  const wetEspressoColor = vec3(0.14, 0.055, 0.018);
  const dryHoleColor = vec3(0.055, 0.032, 0.018);
  const darkSpotColor = mix(vec3(0.025, 0.008, 0.002), vec3(0.24, 0.095, 0.025), smoothstep(0.0, 0.45, uColorProgress));

  const wetFilm = smoothstep(0.38, 0.85, uSaturation).mul(inZone);
  const surfaceSteel = mix(steelColor, wetEspressoColor, wetFilm.mul(0.76));
  const holeCol = mix(dryHoleColor, darkSpotColor, holeSpotted);

  // Dark glistening halo just around each spotted hole before full coalescence
  const spotHalo = invSmoothstep(0.48, 0.24, holeDist).mul(holeSpotted).mul(0.65);
  const spottedSurface = mix(surfaceSteel, darkSpotColor, spotHalo);

  mat.colorNode = mix(spottedSurface, holeCol, holeMask);
  mat.metalnessNode = mix(float(0.94), float(0.12), holeMask.max(spotHalo).max(wetFilm.mul(0.6)));
  mat.roughnessNode = mix(
    mix(float(0.22), float(0.06), wetFilm.max(spotHalo)),
    float(0.52),
    holeMask.mul(float(1.0).sub(holeSpotted.mul(0.85))),
  );
  mat.clearcoat = 0.48;
  mat.clearcoatRoughness = 0.07;

  return {
    material: mat,
    uSaturation,
    uDistributionEvenness,
    uColorProgress,
    uChannelAngle,
  };
}

/**
 * Animated TSL material for the full-basket pre-infusion spotting + converging liquid film
 * & radial rivulets clinging to the 53.6mm perforated underside and feeding into the cone.
 */
function createBasketFilmMaterial() {
  const uTime = uniform(0.0);
  const uCoverage = uniform(0.0);
  const uSaturation = uniform(0.0);
  const uDistributionEvenness = uniform(0.9);
  const uChannelAngle = uniform(Math.PI);
  const uColorProgress = uniform(0.35);
  const uTiger = uniform(0.8);

  const mat = new MeshPhysicalNodeMaterial();

  // CircleGeometry lies in XY before rotateX(+PI/2)
  // Use UV centered in [-1, 1] -> r in [0, 1], theta in [-PI, PI]
  const centered = uv().sub(vec2(0.5, 0.5)).mul(2.0);
  const r = length(centered);
  const theta = atan(centered.y, centered.x);

  // Per-hole pre-infusion spotting on the same 28-scale hex perforation lattice
  const gPos = centered.mul(28.0);
  const row = floor(gPos.y);
  const shiftedX = gPos.x.add(fract(row.mul(0.5)));
  const cellId = vec2(floor(shiftedX), row);
  const cell = fract(vec2(shiftedX, gPos.y)).sub(vec2(0.5, 0.5));
  const holeDist = length(cell);
  const inZone = invSmoothstep(0.86, 0.78, r);
  const holeHash = hash21(cellId);
  const unevenness = clamp(float(1.0).sub(uDistributionEvenness), 0.0, 1.0);
  const patchBias = noise2D(centered.mul(2.1).add(vec2(cos(uChannelAngle), sin(uChannelAngle)))).mul(unevenness).mul(0.3);
  const angleBias = cos(theta.sub(uChannelAngle)).mul(-0.14).add(0.14).mul(unevenness);
  const spread = mix(float(0.16), float(0.45), unevenness);
  const holeThreshold = float(0.08).add(r.mul(0.11)).add(holeHash.mul(spread)).add(patchBias).add(angleBias);
  const holeSpotted = smoothstep(holeThreshold, holeThreshold.add(0.10), uSaturation);
  const spotMask = invSmoothstep(0.42, 0.16, holeDist).mul(holeSpotted).mul(inZone);

  // Inward-flowing radial veins streaming from the outer perimeter (r -> 1) into the center (r -> 0)
  const inflowR = r.mul(4.5).add(uTime.mul(1.85));
  const rivulet1 = fbm(vec2(theta.mul(2.4), inflowR));
  const rivulet2 = noise2D(vec2(theta.mul(6.5).add(sin(r.mul(7.0)).mul(0.6)), inflowR.mul(1.65)));
  const radialStreaks = sin(theta.mul(11.0).add(rivulet1.mul(4.2))).mul(0.5).add(0.5);

  // Subtle bulging liquid dome hanging downward from the basket underside (local +Z before rotateX(PI/2) -> world -Y)
  const edgeFade = invSmoothstep(1.0, 0.72, r);
  const domeBulge = pow(clamp(float(1.0).sub(r), 0.0, 1.0), 1.45).mul(0.0028);
  const veinRelief = rivulet1.mul(0.65).add(radialStreaks.mul(0.35)).mul(0.0009).mul(edgeFade);
  const dropDepth = domeBulge.add(veinRelief).mul(uCoverage);

  // CircleGeometry faces +Z; we rotateX(+PI/2) so +Z points straight DOWN (-Y world)
  mat.positionNode = vec3(positionLocal.x, positionLocal.y, positionLocal.z.add(dropDepth));

  // Rich obsidian-espresso veins swirling with mahogany & golden crema streaks
  const darkEspresso = vec3(0.014, 0.004, 0.001);
  const mahogany = vec3(0.14, 0.038, 0.008);
  const goldenCrema = vec3(0.54, 0.25, 0.065);
  const blond = vec3(0.72, 0.48, 0.22);

  const baseMid = mix(darkEspresso, mahogany, smoothstep(0.0, 0.35, uColorProgress));
  const baseCol = mix(baseMid, blond, smoothstep(0.6, 1.0, uColorProgress));

  const veinMask = smoothstep(0.36, 0.74, rivulet1.mul(0.55).add(rivulet2.mul(0.25)).add(radialStreaks.mul(0.2)))
    .mul(uTiger)
    .mul(float(1.0).sub(smoothstep(0.78, 1.0, uColorProgress)));

  // Darker deep espresso near the perimeter perforations, richer golden veins as they converge inward
  const edgeDarken = mix(float(1.0), float(0.48), smoothstep(0.55, 0.98, r));
  const filmCol = mix(baseCol, goldenCrema, veinMask.mul(0.82)).mul(edgeDarken);
  // Early pre-infusion spots are deep glossy near-black espresso
  mat.colorNode = mix(darkEspresso.mul(1.35), filmCol, smoothstep(0.08, 0.42, uCoverage));

  // Organic scalloped wet edge so liquid visibly coalesces across the full perforated face
  const organicEdge = invSmoothstep(
    float(1.02),
    float(0.62),
    r.sub(rivulet1.mul(0.18)).add(float(1.0).sub(uCoverage).mul(0.65)),
  );
  const filmAlpha = organicEdge.mul(uCoverage).mul(1.15);
  const spotAlpha = spotMask.mul(0.9);
  mat.opacityNode = clamp(filmAlpha.max(spotAlpha), 0.0, 0.96);
  mat.transparent = true;
  mat.roughnessNode = mix(float(0.045), float(0.14), veinMask.mul(uCoverage));
  mat.metalnessNode = float(0.02);
  mat.clearcoat = 1.0;
  mat.clearcoatRoughness = 0.04;
  mat.ior = 1.38;

  return {
    material: mat,
    uTime,
    uCoverage,
    uSaturation,
    uDistributionEvenness,
    uChannelAngle,
    uColorProgress,
    uTiger,
  };
}

/**
 * Animated TSL material for the honey-like espresso stream & wide converging basket cone.
 */
function createStreamMaterial() {
  const uTime = uniform(0.0);
  const uColorProgress = uniform(0.35);
  const uTiger = uniform(0.8);
  const uStreamRadius = uniform(0.0028);
  const uConeFlare = uniform(0.0235);
  const uWobble = uniform(0.00055);
  const uLength = uniform(0.075);

  const mat = new MeshPhysicalNodeMaterial();

  // Base cylinder geometry has y in [0, 1] (0 = cup surface, 1 = basket underside) and radius = 1
  const t = clamp(uv().y, 0.0, 1.0);
  const angle = uv().x.mul(Math.PI * 2.0);

  // Two-stage catenoid meniscus that stays cleanly INSIDE the 53.6mm (r=0.0268m) basket rim:
  // 1) Wide shallow apron hugging the full perforated basket underside (feeds from outer ring!)
  const wideApron = pow(smoothstep(0.76, 1.0, t), 3.6).mul(uConeFlare);
  // 2) Viscous converging central shoulder tapering gracefully into the mouse-tail
  const shoulderCone = pow(smoothstep(0.52, 0.94, t), 2.3).mul(uConeFlare.mul(0.32));

  // Organic radial rivulet lobing on the upper cone shoulder (periodic in angle -> zero seam)
  const shoulderMask = smoothstep(0.56, 0.86, t).mul(invSmoothstep(1.0, 0.92, t));
  const lobe = sin(angle.mul(6.0).add(uTime.mul(2.1)))
    .mul(0.055)
    .add(sin(angle.mul(10.0).sub(uTime.mul(1.65)).add(t.mul(5.0))).mul(0.035))
    .mul(shoulderMask);

  // Subtle gravity-accelerated thinning toward the bottom + viscous surface-tension beading pulses
  const gravityThin = mix(float(0.76), float(1.06), t);
  const pulse = sin(t.mul(17.0).add(uTime.mul(12.5)))
    .mul(0.085)
    .add(sin(t.mul(29.0).add(uTime.mul(18.5))).mul(0.038))
    .add(1.0);
  const rawRadius = uStreamRadius.mul(gravityThin).mul(pulse).add(wideApron).add(shoulderCone);
  // Allow thinning down to 0.55mm mouse-tail during post-shot drip-off while clamping inside basket rim
  const radius = clamp(rawRadius.mul(float(1.0).add(lobe)), float(0.00055), float(0.0254));

  // Noise-driven lateral wobble (zero at basket attachment, gentle organic sway mid-stream)
  const wobbleMask = invSmoothstep(1.0, 0.72, t).mul(smoothstep(0.0, 0.14, t));
  const wx = sin(t.mul(8.5).add(uTime.mul(9.8)))
    .add(cos(t.mul(15.0).add(uTime.mul(6.4))).mul(0.35))
    .mul(uWobble)
    .mul(wobbleMask);
  const wz = cos(t.mul(7.2).add(uTime.mul(8.4)))
    .add(sin(t.mul(13.0).add(uTime.mul(5.9))).mul(0.35))
    .mul(uWobble)
    .mul(wobbleMask);

  const displacedX = positionLocal.x.mul(radius).add(wx);
  const displacedZ = positionLocal.z.mul(radius).add(wz);
  const displacedY = positionLocal.y.mul(uLength);

  mat.positionNode = vec3(displacedX, displacedY, displacedZ);

  // Seamless periodic tiger-striping (uses cos/sin of angle so there is zero UV seam around 360°)
  const twistAngle = angle.add(t.mul(1.65)).add(sin(t.mul(4.2).add(uTime.mul(2.2))).mul(0.32));
  const flowT = t.mul(6.2).add(uTime.mul(4.5));
  const stripeNoise = fbm(vec2(cos(twistAngle).mul(1.65).add(sin(twistAngle).mul(0.85)), flowT));
  const fineStreak = noise2D(vec2(sin(twistAngle.mul(2.0)).mul(2.4).add(cos(twistAngle.mul(3.0)).mul(1.3)), t.mul(15.0).add(uTime.mul(8.0))));
  const darkVein = invSmoothstep(0.55, 0.24, stripeNoise.mul(0.66).add(fineStreak.mul(0.34)));

  const nearBlack = vec3(0.018, 0.005, 0.0015);
  const mahogany = vec3(0.18, 0.052, 0.011);
  const goldenCrema = vec3(0.62, 0.31, 0.085);
  const blond = vec3(0.76, 0.54, 0.26);

  const baseMid = mix(nearBlack, mahogany, smoothstep(0.0, 0.32, uColorProgress));
  const baseCol = mix(baseMid, blond, smoothstep(0.58, 1.0, uColorProgress));

  // Tiger-stripe bands appear strongest in mid-extraction, with deep dark espresso veins between golden streaks
  const stripeStrength = uTiger.mul(float(1.0).sub(smoothstep(0.76, 1.0, uColorProgress)));
  const goldMask = smoothstep(0.46, 0.76, stripeNoise.mul(0.65).add(fineStreak.mul(0.35))).mul(stripeStrength);
  const withDarkVeins = mix(baseCol, nearBlack, darkVein.mul(stripeStrength).mul(0.68));
  mat.colorNode = mix(withDarkVeins, goldenCrema, goldMask.mul(0.88));

  mat.roughnessNode = mix(float(0.045), float(0.15), goldMask);
  mat.metalnessNode = float(0.02);
  mat.clearcoat = 1.0;
  mat.clearcoatRoughness = 0.035;
  mat.ior = 1.38;

  return {
    material: mat,
    uTime,
    uColorProgress,
    uTiger,
    uStreamRadius,
    uConeFlare,
    uWobble,
    uLength,
  };
}

/**
 * Opaque espresso liquid body matched to the outer glass profile (minus 0.45 mm for optical
 * refraction fill) on the side wall and smoothly meeting the inner glass radius at the top lip,
 * with openEnded = true so it never occludes the crema disc.
 * Rich near-black espresso core with warm backlit ruby-amber Fresnel rim glow.
 */
function createEspressoBodyMaterial() {
  const uLiquidHeight = uniform(0.02);
  const uSettleAge = uniform(0.0);
  const uRichness = uniform(0.85);

  const mat = new MeshPhysicalNodeMaterial();

  // Open-ended unit cylinder y in [0, 1], radius 1 on outer wall
  const t = clamp(positionLocal.y, 0.0, 1.0);
  const localY = float(CUP_INNER_FLOOR_Y + 0.0001).add(t.mul(uLiquidHeight));

  // Inner glass radius (for seamless top lip transition into the crema disc)
  const seg1 = clamp(localY.sub(CUP_INNER_FLOOR_Y).div(CUP_INNER_CURVE_Y - CUP_INNER_FLOOR_Y), 0.0, 1.0).mul(0.0195);
  const seg2 = clamp(localY.sub(CUP_INNER_CURVE_Y).div(CUP_INNER_WALL_LOW_Y - CUP_INNER_CURVE_Y), 0.0, 1.0).mul(0.0238 - 0.0195);
  const seg3 = clamp(localY.sub(CUP_INNER_WALL_LOW_Y).div(CUP_INNER_WALL_TOP_Y - CUP_INNER_WALL_LOW_Y), 0.0, 1.0).mul(0.0268 - 0.0238);
  const innerR = clamp(seg1.add(seg2).add(seg3).sub(GLASS_EPSILON), 0.0005, 0.0266);

  // Outer glass profile minus 0.45 mm so dark espresso optically fills the glass wall without a 3 mm air gap
  const oSeg1 = clamp(localY.sub(CUP_OUTER_LOW_Y).div(CUP_OUTER_MID_Y - CUP_OUTER_LOW_Y), 0.0, 1.0).mul(0.0265 - 0.0245);
  const oSeg2 = clamp(localY.sub(CUP_OUTER_MID_Y).div(CUP_OUTER_TOP_Y - CUP_OUTER_MID_Y), 0.0, 1.0).mul(0.0298 - 0.0265);
  const outerR = clamp(float(0.0245).add(oSeg1).add(oSeg2).sub(OPTICAL_INSET), 0.020, 0.0296);

  // Smoothly tuck the very top shoulder from outerR into innerR so it meets the crema disc cleanly
  const bodyR = mix(outerR, innerR, smoothstep(0.92, 1.0, t));

  // Subtle 1.4mm concave meniscus rise where the top outer wall meets the glass
  const meniscusLift = pow(smoothstep(0.84, 1.0, t), 2.0).mul(MENISCUS_HEIGHT);

  mat.positionNode = vec3(
    positionLocal.x.mul(bodyR),
    t.mul(uLiquidHeight).add(meniscusLift),
    positionLocal.z.mul(bodyR),
  );

  // Near-black espresso (#090301-#160703) with warm backlit ruby-amber Fresnel rim (#6e2308-#a83b10)
  const ndotv = clamp(dot(normalView, positionViewDirection).abs(), 0.0, 1.0);
  const fresnel = pow(float(1.0).sub(ndotv), float(2.8));

  const nearBlack = vec3(0.003, 0.001, 0.0003);
  const darkEspresso = vec3(0.0075, 0.0022, 0.0008);
  const rubyAmber = vec3(0.26, 0.032, 0.0045);
  const espressoCore = mix(nearBlack, darkEspresso, smoothstep(0.0, 0.72, t));
  const espressoHeart = mix(espressoCore, rubyAmber, fresnel.mul(0.76));
  const espressoRim = vec3(0.045, 0.014, 0.003);
  const cremaBand = mix(vec3(0.14, 0.045, 0.009), vec3(0.24, 0.088, 0.018), clamp(uRichness, 0.25, 1.0));

  // As settleAge increases (0..90s), the visible crema collar subtly thins toward the top
  const settle = clamp(uSettleAge.div(90.0), 0.0, 1.0);
  const cremaStart = mix(float(0.80), float(0.89), settle);
  const midGrad = mix(espressoHeart, espressoRim, smoothstep(0.55, cremaStart, t));
  mat.colorNode = mix(midGrad, cremaBand, smoothstep(cremaStart, 0.985, t));

  // Warm backlit ruby-amber edge glow on the dark liquid body below the crema band
  const belowCrema = invSmoothstep(0.95, 0.76, t);
  mat.emissiveNode = rubyAmber.mul(fresnel).mul(0.28).mul(belowCrema);

  mat.roughnessNode = mix(float(0.14), float(0.44), smoothstep(cremaStart, 0.985, t));
  mat.metalnessNode = float(0.0);
  mat.clearcoat = 0.22;
  mat.clearcoatRoughness = 0.18;
  mat.envMapIntensity = 0.26;

  return {
    material: mat,
    uLiquidHeight,
    uSettleAge,
    uRichness,
  };
}

/**
 * 2D GPU-simulated crema surface inside the espresso glass opening.
 * Models radial outward advection from the landing stream, vortex swirl,
 * rich hazelnut-to-tiger-stripe marbling, dark wall collar, micro-bubble specular glints,
 * concave capillary meniscus lip, and post-shot settleAge lifecycle.
 */
function createCremaMaterial() {
  const uTime = uniform(0.0);
  const uSwirlPhase = uniform(0.0);
  const uRichness = uniform(0.85);
  const uColorProgress = uniform(0.35);
  const uImpactIntensity = uniform(0.0);
  const uSettleAge = uniform(0.0);

  const mat = new MeshPhysicalNodeMaterial();

  const centered = uv().sub(vec2(0.5, 0.5)).mul(2.0);
  const r = length(centered);
  const theta = atan(centered.y, centered.x);

  // Subtle 1.4mm concave meniscus lip curving up to kiss the inner glass wall
  const meniscusCurve = pow(smoothstep(0.74, 1.0, r), 2.2).mul(MENISCUS_HEIGHT);
  mat.positionNode = vec3(positionLocal.x, positionLocal.y.add(meniscusCurve), positionLocal.z);

  // Vortex swirl stronger near center where stream lands
  const swirlAngle = theta.add(uSwirlPhase.mul(float(1.4).sub(r.mul(0.85))));
  // Outward radial flow away from stream landing point
  const advectedR = r.sub(uTime.mul(0.28).mul(uImpactIntensity.mul(0.7).add(0.3)));

  // ~3x finer organic tiger-stripe & hazelnut marbling swirls + dark roast flecks
  const swirlUV = vec2(cos(swirlAngle).mul(r), sin(swirlAngle).mul(r));
  const marble1 = fbm(swirlUV.mul(9.6).add(vec2(advectedR.mul(3.4), uSwirlPhase.mul(0.28))));
  const marble2 = fbm(swirlUV.mul(21.5).sub(vec2(uSwirlPhase.mul(0.45), advectedR.mul(4.8))));
  const roastFleckNoise = noise2D(swirlUV.mul(44.0).add(vec2(3.7, 8.1)));
  const darkFleck = invSmoothstep(0.26, 0.08, roastFleckNoise);
  const microFoam = noise2D(uv().mul(120.0).add(vec2(uTime.mul(0.18), 0.0)));
  // Micro-bubble specular glints across the fresh crema surface
  const bubbleCell = noise2D(uv().mul(195.0).add(vec2(uSwirlPhase.mul(0.12), uTime.mul(0.08))));
  const settle = clamp(uSettleAge.div(90.0), 0.0, 1.0);
  const bubbleGlint = smoothstep(0.78, 0.96, bubbleCell).mul(float(1.0).sub(settle.mul(0.65)));

  // Concentric impact ripple rings right around center only while actively pouring
  const ripple = sin(r.mul(36.0).sub(uTime.mul(18.0)))
    .mul(invSmoothstep(0.55, 0.0, r))
    .mul(uImpactIntensity)
    .mul(0.15);

  const darkTiger = vec3(0.016, 0.0045, 0.001);
  const deepChestnut = vec3(0.055, 0.016, 0.0035);
  const richHazelnut = vec3(0.165, 0.058, 0.012);
  const goldenCaramel = vec3(0.32, 0.142, 0.032);
  const warmBlond = vec3(0.42, 0.24, 0.085);

  const band = clamp(marble1.mul(0.58).add(marble2.mul(0.42)).add(ripple), 0.0, 1.0);
  const cremaDark = mix(darkTiger, deepChestnut, smoothstep(0.16, 0.40, band));
  const cremaBase = mix(cremaDark, richHazelnut, smoothstep(0.36, 0.66, band));
  const cremaHighlight = mix(cremaBase, goldenCaramel, smoothstep(0.66, 0.89, band));
  const mottledCrema = mix(cremaHighlight, darkTiger, darkFleck.mul(0.52));

  // Subtle golden foam impact swirl at center ONLY while actively pouring (uImpactIntensity > 0)
  const centerSwirl = invSmoothstep(0.24, 0.0, r).mul(uImpactIntensity).mul(0.16);
  // Cap blondMix <= 0.22 so AgX never pulls crema into flat salmon
  const blondMix = clamp(smoothstep(0.76, 1.0, uColorProgress).mul(0.22), 0.0, 0.22);
  const richMix = mix(warmBlond, mottledCrema, clamp(uRichness, 0.30, 1.0));
  // Settling gently deepens and calms crema tone as microfoam dissipates
  const settledCol = mix(richMix, deepChestnut.mul(1.4), settle.mul(0.28));
  // Dark caramel edge collar where the meniscus kisses the glass
  const wallCollar = smoothstep(0.72, 1.0, r);
  const withCollar = mix(settledCol, darkTiger.mul(1.45), wallCollar.mul(0.68));
  const withImpact = mix(withCollar, goldenCaramel, centerSwirl);
  const finalCol = mix(withImpact, warmBlond, blondMix)
    .mul(float(0.86).add(microFoam.mul(0.20)))
    .add(goldenCaramel.mul(bubbleGlint).mul(0.18));

  mat.colorNode = finalCol;
  const baseRough = mix(float(0.36), float(0.28), uImpactIntensity.mul(invSmoothstep(0.5, 0.0, r)));
  mat.roughnessNode = clamp(
    baseRough.add(settle.mul(0.08)).sub(bubbleGlint.mul(0.18)),
    0.18,
    0.54,
  );
  mat.metalnessNode = float(0.0);
  mat.specularIntensity = 0.35;
  mat.clearcoat = 0.0;

  return {
    material: mat,
    uTime,
    uSwirlPhase,
    uRichness,
    uColorProgress,
    uImpactIntensity,
    uSettleAge,
  };
}

/**
 * Subtle inner-glass condensation mist band above the hot espresso line.
 * Driven by settleAge so it gently clears over time without requiring continuous animation frames.
 */
function createCondensationMaterial() {
  const uOpacity = uniform(0.0);
  const tile = getSharedSurfaceTile();
  const mat = new MeshStandardNodeMaterial();

  const v = clamp(uv().y, 0.0, 1.0);
  const mistTex = texture(tile, vec2(uv().x.mul(2.5), v.mul(1.8)));
  const vertMask = smoothstep(0.0, 0.18, v).mul(invSmoothstep(1.0, 0.25, v));
  const breakup = float(0.55).add(mistTex.r.mul(0.30)).add(mistTex.b.mul(0.15));

  mat.colorNode = vec3(0.88, 0.85, 0.82);
  mat.opacityNode = clamp(vertMask.mul(breakup).mul(uOpacity), 0.0, 0.24);
  mat.transparent = true;
  mat.depthWrite = false;
  mat.roughnessNode = float(0.85);
  mat.metalnessNode = float(0.0);
  mat.side = THREE.FrontSide;

  return { material: mat, uOpacity };
}

/**
 * Lightweight single-sided vertex-bent steam ribbon material.
 * Uses the shared mipmapped surface tile for smooth wisps with minimal shader cost.
 */
function createSteamRibbonMaterial(phaseOffset: number) {
  const uTime = uniform(0.0);
  const uOpacity = uniform(0.0);
  const tile = getSharedSurfaceTile();
  const mat = new MeshStandardNodeMaterial();

  const u = uv().x;
  const v = uv().y;

  // Gentle rising sinusoidal vertex sway anchored at bottom (v = 0)
  const bendMask = pow(clamp(v, 0.0, 1.0), 1.35);
  const swayX = sin(v.mul(5.2).sub(uTime.mul(1.55)).add(phaseOffset)).mul(0.0042).mul(bendMask);
  const swayZ = cos(v.mul(4.1).sub(uTime.mul(1.15)).add(phaseOffset * 1.7)).mul(0.0028).mul(bendMask);
  mat.positionNode = vec3(positionLocal.x.add(swayX), positionLocal.y, positionLocal.z.add(swayZ));

  // Scrolling mipmapped wisp mask
  const scrollUV1 = vec2(u.mul(1.3).add(sin(v.mul(3.0).sub(uTime.mul(0.7))).mul(0.12)), v.mul(1.4).sub(uTime.mul(0.28)));
  const scrollUV2 = vec2(u.mul(2.1).add(0.37), v.mul(2.2).sub(uTime.mul(0.46)));
  const wisp1 = texture(tile, scrollUV1).r;
  const wisp2 = texture(tile, scrollUV2).b;
  const wisp = smoothstep(0.28, 0.82, wisp1.mul(0.6).add(wisp2.mul(0.4)));

  const horizMask = invSmoothstep(1.0, 0.18, u.sub(0.5).mul(2.0).abs());
  const vertMask = smoothstep(0.0, 0.22, v).mul(invSmoothstep(1.0, 0.34, v));

  mat.colorNode = vec3(0.95, 0.91, 0.86);
  mat.opacityNode = clamp(wisp.mul(horizMask).mul(vertMask).mul(uOpacity), 0.0, 0.22);
  mat.transparent = true;
  mat.depthTest = true;
  mat.depthWrite = false;
  mat.roughnessNode = float(1.0);
  mat.metalnessNode = float(0.0);
  mat.side = THREE.FrontSide;

  return { material: mat, uTime, uOpacity };
}

/**
 * Thin pale watery channeling spray jet material.
 */
function createChannelJetMaterial() {
  const uTime = uniform(0.0);
  const uOpacity = uniform(0.0);
  const mat = new MeshPhysicalNodeMaterial();

  const flicker = noise2D(vec2(uv().x.mul(14.0).add(uTime.mul(22.0)), uv().y.mul(4.0)));
  mat.colorNode = mix(vec3(0.72, 0.46, 0.2), vec3(0.92, 0.78, 0.54), flicker);
  mat.opacityNode = uOpacity.mul(float(0.65).add(flicker.mul(0.35)));
  mat.transparent = true;
  mat.roughnessNode = float(0.08);
  mat.clearcoat = 1.0;

  return { material: mat, uTime, uOpacity };
}

export interface ExtractionVisualOptions {
  /** 0 = uneven/clumpy puck, 1 = perfectly level WDT distribution */
  distributionEvenness?: number;
  /** Optional explicit pre-infusion saturation override (0..1) */
  preInfusion?: number;
  /** Optional explicit flow rate override (g/s) */
  flowRateGps?: number;
  /** Optional post-shot settle age in seconds */
  settleAgeSec?: number;
  /** Optional steam intensity multiplier (0..1) */
  steamIntensity?: number;
}

interface BeadData {
  baseAngle: number;
  baseRadius: number;
  phase: number;
  size: number;
}

interface DripDrop {
  active: boolean;
  y: number;
  vy: number;
  x: number;
  z: number;
  size: number;
}

export class ExtractionVisuals {
  readonly group = new THREE.Group();

  private beadsMesh: THREE.InstancedMesh;
  private beadsData: BeadData[] = [];
  private dummy = new THREE.Object3D();
  private readonly zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);

  private dripsMesh: THREE.InstancedMesh;
  private dripsData: DripDrop[] = [];
  private lastActiveDripCount = 0;
  private dripSpawnAccum = 0;

  private basketFilmMesh: THREE.Mesh;
  private basketFilmUniforms: ReturnType<typeof createBasketFilmMaterial>;

  private streamMesh: THREE.Mesh;
  private streamUniforms: ReturnType<typeof createStreamMaterial>;

  private espressoBodyMesh: THREE.Mesh;
  private espressoBodyUniforms: ReturnType<typeof createEspressoBodyMaterial>;
  private cremaMeniscusMesh: THREE.Mesh;
  private cremaMesh: THREE.Mesh;
  private cremaUniforms: ReturnType<typeof createCremaMaterial>;

  private condensationMesh: THREE.Mesh;
  private condensationUniforms: ReturnType<typeof createCondensationMaterial>;

  private steamRibbons: Array<{
    mesh: THREE.Mesh;
    uniforms: ReturnType<typeof createSteamRibbonMaterial>;
  }> = [];

  private jetMeshes: THREE.Mesh[] = [];
  private jetUniforms: ReturnType<typeof createChannelJetMaterial>;

  private swirlPhase = 0;
  private beadsWereVisible = false;
  private distributionEvenness = 0.9;
  private settleAgeSec = 0;
  private steamIntensity = 1.0;
  private lastSteamBaseOpacity = 0;
  private lastImpactSplash = 0;

  // Inner glass dimensions matching EspressoScene.buildScaleAndCup()
  private readonly liquidBottomY = CUP_ORIGIN_Y + CUP_INNER_FLOOR_Y + 0.0001;
  private readonly liquidMaxHeight = CUP_INNER_WALL_TOP_Y - CUP_INNER_FLOOR_Y - 0.0046;
  private readonly basketY = BASKET_BOTTOM_Y;

  constructor(scene: THREE.Scene) {
    // 1. Pre-infusion & perimeter-feeding espresso beads across the ENTIRE 53.6mm basket floor
    const beadGeo = new THREE.SphereGeometry(0.00175, 12, 10);
    const beadMat = new THREE.MeshPhysicalMaterial({
      color: 0x220a03,
      roughness: 0.055,
      metalness: 0.02,
      clearcoat: 1.0,
      clearcoatRoughness: 0.035,
    });
    const beadCount = 56;
    this.beadsMesh = new THREE.InstancedMesh(beadGeo, beadMat, beadCount);
    this.beadsMesh.frustumCulled = false;

    const ringDefs = [
      { r: 0.0055, n: 6 },
      { r: 0.0112, n: 12 },
      { r: 0.0172, n: 16 },
      { r: 0.0232, n: 22 },
    ];
    let bIdx = 0;
    for (let ri = 0; ri < ringDefs.length; ri++) {
      const def = ringDefs[ri];
      for (let k = 0; k < def.n; k++) {
        this.beadsData.push({
          baseAngle: (k / def.n) * Math.PI * 2 + (ri % 2) * 0.22 + ((bIdx * 7) % 5) * 0.04,
          baseRadius: def.r + ((bIdx * 17) % 5) * 0.00045,
          phase: (bIdx * 0.67) % (Math.PI * 2),
          size: 0.72 + ((bIdx * 29) % 10) * 0.06,
        });
        // Keep count = MAX_CAPACITY permanently for Three r174 WebGPU InstancedMesh
        this.beadsMesh.setMatrixAt(bIdx, this.zeroMatrix);
        bIdx++;
      }
    }
    this.beadsMesh.instanceMatrix.needsUpdate = true;
    this.beadsMesh.visible = false;
    this.group.add(this.beadsMesh);

    // 1a. Post-shot drip-off droplet pool (detaches from thinning mouse-tail when pump stops)
    const dripGeo = new THREE.SphereGeometry(0.00145, 10, 8);
    const dripCount = 8;
    this.dripsMesh = new THREE.InstancedMesh(dripGeo, beadMat, dripCount);
    this.dripsMesh.frustumCulled = false;
    this.dripsMesh.visible = false;
    for (let i = 0; i < dripCount; i++) {
      this.dripsData.push({ active: false, y: 0, vy: 0, x: 0, z: 0, size: 1 });
      this.dripsMesh.setMatrixAt(i, this.zeroMatrix);
    }
    this.dripsMesh.instanceMatrix.needsUpdate = true;
    this.group.add(this.dripsMesh);

    // 1b. Full-basket pre-infusion spotting + converging wet liquid film across the 53.6mm underside
    const filmGeo = new THREE.CircleGeometry(0.0265, 64);
    this.basketFilmUniforms = createBasketFilmMaterial();
    this.basketFilmMesh = new THREE.Mesh(filmGeo, this.basketFilmUniforms.material);
    this.basketFilmMesh.rotation.x = Math.PI / 2;
    this.basketFilmMesh.position.y = this.basketY - 0.00035;
    this.basketFilmMesh.visible = false;
    this.basketFilmMesh.frustumCulled = false;
    this.group.add(this.basketFilmMesh);

    // 2. Animated honey-like espresso stream + wide converging cone (unit cylinder shifted so y in [0, 1])
    const streamGeo = new THREE.CylinderGeometry(1.0, 1.0, 1.0, 40, 64, true);
    streamGeo.translate(0, 0.5, 0);
    this.streamUniforms = createStreamMaterial();
    this.streamMesh = new THREE.Mesh(streamGeo, this.streamUniforms.material);
    this.streamMesh.visible = false;
    this.streamMesh.frustumCulled = false;
    this.group.add(this.streamMesh);

    // 3. Rising espresso liquid body matched to the outer glass profile (openEnded = true so top cap never occludes crema)
    const bodyGeo = new THREE.CylinderGeometry(1.0, 1.0, 1.0, 64, 24, true);
    bodyGeo.translate(0, 0.5, 0);
    this.espressoBodyUniforms = createEspressoBodyMaterial();
    this.espressoBodyMesh = new THREE.Mesh(bodyGeo, this.espressoBodyUniforms.material);
    this.espressoBodyMesh.position.y = this.liquidBottomY;
    this.espressoBodyMesh.visible = false;
    this.espressoBodyMesh.frustumCulled = false;
    this.group.add(this.espressoBodyMesh);

    // Delicate dark-hazelnut capillary meniscus collar hugging the inner glass wall at the crema line
    const meniscusMat = new THREE.MeshPhysicalMaterial({
      color: 0x4a1f08,
      roughness: 0.24,
      metalness: 0.0,
      clearcoat: 0.72,
      clearcoatRoughness: 0.14,
      envMapIntensity: 0.45,
    });
    this.cremaMeniscusMesh = new THREE.Mesh(new THREE.TorusGeometry(1.0, 0.022, 10, 56), meniscusMat);
    this.cremaMeniscusMesh.rotation.x = Math.PI / 2;
    this.cremaMeniscusMesh.position.y = this.liquidBottomY;
    this.cremaMeniscusMesh.visible = false;
    this.group.add(this.cremaMeniscusMesh);

    // 4. 2D GPU-simulated crema surface polar disc with concave meniscus lip
    const cremaGeo = createPolarDiscGeometry(56, 14);
    this.cremaUniforms = createCremaMaterial();
    this.cremaMesh = new THREE.Mesh(cremaGeo, this.cremaUniforms.material);
    this.cremaMesh.position.y = this.liquidBottomY;
    this.cremaMesh.visible = false;
    this.cremaMesh.frustumCulled = false;
    this.group.add(this.cremaMesh);

    // 4b. Inner-glass condensation fog band just above the hot crema line
    const condGeo = new THREE.CylinderGeometry(0.0261, 0.0246, 0.018, 48, 1, true);
    condGeo.translate(0, 0.009, 0);
    this.condensationUniforms = createCondensationMaterial();
    this.condensationMesh = new THREE.Mesh(condGeo, this.condensationUniforms.material);
    this.condensationMesh.position.y = this.liquidBottomY;
    this.condensationMesh.renderOrder = 9;
    this.condensationMesh.castShadow = false;
    this.condensationMesh.receiveShadow = false;
    this.condensationMesh.visible = false;
    this.group.add(this.condensationMesh);

    // 4c. Two narrow single-sided vertex-bent steam ribbons above the cup (<= 5% framebuffer area)
    const ribbonConfigs = [
      { rotY: 0.35, offsetX: -0.003, offsetZ: 0.002, phase: 0.0 },
      { rotY: 1.52, offsetX: 0.0035, offsetZ: -0.0025, phase: 2.35 },
    ];
    for (const cfg of ribbonConfigs) {
      const ribbonGeo = new THREE.PlaneGeometry(0.017, 0.056, 4, 16);
      ribbonGeo.translate(0, 0.028, 0); // anchor bottom at y = 0
      const uniforms = createSteamRibbonMaterial(cfg.phase);
      const mesh = new THREE.Mesh(ribbonGeo, uniforms.material);
      mesh.position.set(cfg.offsetX, this.liquidBottomY + 0.01, cfg.offsetZ);
      mesh.rotation.y = cfg.rotY;
      mesh.renderOrder = 11;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.frustumCulled = false;
      mesh.visible = false;
      this.steamRibbons.push({ mesh, uniforms });
      this.group.add(mesh);
    }

    // 5. Channeling sideways spurting jets (up to 2 thin parabolic arcs)
    this.jetUniforms = createChannelJetMaterial();
    for (let j = 0; j < 2; j++) {
      const curve = new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(0.014, 0, 0),
        new THREE.Vector3(0.036 + j * 0.012, -0.018 - j * 0.006, j * 0.006),
        new THREE.Vector3(0.056 + j * 0.016, -0.075, j * 0.014),
      );
      const jetGeo = new THREE.TubeGeometry(curve, 24, 0.00055, 8, false);
      const jetMesh = new THREE.Mesh(jetGeo, this.jetUniforms.material);
      jetMesh.position.y = this.basketY - 0.0005;
      jetMesh.visible = false;
      this.jetMeshes.push(jetMesh);
      this.group.add(jetMesh);
    }

    scene.add(this.group);
  }

  /** Set overall steam visibility/intensity multiplier (0 = off, 1 = full). */
  setSteamIntensity(v: number): void {
    this.steamIntensity = Math.max(0, Math.min(1, v));
    const steamOpacity = this.lastSteamBaseOpacity * this.steamIntensity;
    const steamActive = this.steamIntensity > 0.005 && steamOpacity > 0.005;
    for (let i = 0; i < this.steamRibbons.length; i++) {
      const r = this.steamRibbons[i];
      r.mesh.visible = steamActive;
      r.uniforms.uOpacity.value = steamActive ? steamOpacity * (i === 0 ? 1.0 : 0.82) : 0;
    }
    this.updateCondensationOpacity(this.espressoBodyMesh.visible);
  }

  /** Cleanly hide any airborne drip-off particles (e.g. when grading locks). */
  retireDrips(): void {
    this.dripSpawnAccum = 0;
    for (let i = 0; i < this.dripsData.length; i++) {
      this.dripsData[i].active = false;
    }
    if (this.lastActiveDripCount > 0) {
      for (let i = 0; i < this.lastActiveDripCount; i++) {
        this.dripsMesh.setMatrixAt(i, this.zeroMatrix);
      }
      this.dripsMesh.instanceMatrix.needsUpdate = true;
      this.lastActiveDripCount = 0;
    }
    this.dripsMesh.visible = false;
  }

  /** Set elapsed seconds since shot completion to settle crema and clear condensation without extra frames. */
  setSettleAge(sec: number): void {
    this.settleAgeSec = Math.max(0, sec);
    this.cremaUniforms.uSettleAge.value = this.settleAgeSec;
    this.espressoBodyUniforms.uSettleAge.value = this.settleAgeSec;
    this.updateCondensationOpacity(this.espressoBodyMesh.visible);
  }

  /** Set puck distribution evenness (0 = uneven/clumpy, 1 = level WDT) for pre-infusion basket spotting. */
  setDistributionEvenness(v: number): void {
    this.distributionEvenness = Math.max(0, Math.min(1, v));
    this.basketFilmUniforms.uDistributionEvenness.value = this.distributionEvenness;
  }

  private updateCondensationOpacity(hasLiquid: boolean): void {
    if (!hasLiquid) {
      this.condensationUniforms.uOpacity.value = 0;
      this.condensationMesh.visible = false;
      return;
    }
    const fade = Math.exp(-this.settleAgeSec / 55);
    const op = 0.16 * fade * Math.max(0.25, this.steamIntensity);
    this.condensationUniforms.uOpacity.value = op;
    this.condensationMesh.visible = op > 0.005;
  }

  update(
    shot: ShotState,
    dt: number,
    elapsed: number,
    basketWetnessUniform?: { value: number },
    options?: ExtractionVisualOptions,
  ): void {
    if (options?.distributionEvenness !== undefined) {
      this.distributionEvenness = Math.max(0, Math.min(1, options.distributionEvenness));
    }
    if (options?.steamIntensity !== undefined) {
      this.steamIntensity = Math.max(0, Math.min(1, options.steamIntensity));
    }
    if (options?.settleAgeSec !== undefined) {
      this.settleAgeSec = Math.max(0, options.settleAgeSec);
    }

    const effectiveSat = options?.preInfusion !== undefined
      ? Math.max(0, Math.min(1, options.preInfusion))
      : shot.saturation;
    const effectiveFlow = options?.flowRateGps !== undefined
      ? Math.max(0, options.flowRateGps)
      : shot.flowRateGps;

    // Update basket wetness
    if (basketWetnessUniform) {
      const targetWet = shot.started ? Math.min(1, effectiveSat * 1.35) : 0;
      basketWetnessUniform.value += (targetWet - basketWetnessUniform.value) * Math.min(1, dt * 6);
    }

    // Fill level in cup (0..1 for 0..56g)
    const fillFrac = Math.min(1, shot.yieldGrams / 56);
    const liquidHeight = Math.max(0.0005, fillFrac * this.liquidMaxHeight);
    const surfaceLocalY = CUP_INNER_FLOOR_Y + 0.0001 + liquidHeight;
    const surfaceY = CUP_ORIGIN_Y + surfaceLocalY;

    // Exact inner glass radius at liquid surface (minus 0.3mm anti-z-fighting epsilon)
    const surfaceRadius = cupInnerRadiusAt(surfaceLocalY);
    const meniscusTopRadius = cupInnerRadiusAt(Math.min(CUP_INNER_WALL_TOP_Y, surfaceLocalY + MENISCUS_HEIGHT));
    const hasLiquid = shot.yieldGrams > 0.2;

    if (hasLiquid) {
      this.espressoBodyMesh.visible = true;
      this.espressoBodyUniforms.uLiquidHeight.value = liquidHeight;
      this.espressoBodyUniforms.uSettleAge.value = this.settleAgeSec;
      this.espressoBodyUniforms.uRichness.value = shot.cremaRichness;

      this.cremaMesh.visible = true;
      this.cremaMesh.position.y = surfaceY + 0.00015;
      this.cremaMesh.scale.set(surfaceRadius, 1, surfaceRadius);

      this.cremaMeniscusMesh.visible = true;
      this.cremaMeniscusMesh.position.y = surfaceY + MENISCUS_HEIGHT * 0.82;
      const meniscusR = Math.max(0.001, meniscusTopRadius - 0.00015);
      this.cremaMeniscusMesh.scale.set(meniscusR, meniscusR, meniscusR);

      // Position inner-glass condensation band immediately above the crema meniscus
      const condHeight = Math.max(0.003, Math.min(0.018, CUP_INNER_WALL_TOP_Y - surfaceLocalY - 0.002));
      this.condensationMesh.position.y = surfaceY + MENISCUS_HEIGHT * 0.6;
      this.condensationMesh.scale.set(1, condHeight / 0.018, 1);
    } else {
      this.espressoBodyMesh.visible = false;
      this.cremaMesh.visible = false;
      this.cremaMeniscusMesh.visible = false;
    }
    this.updateCondensationOpacity(hasLiquid && shot.yieldGrams > 2.0);

    // Post-shot drip-off droplet physics (detaches from thinning mouse-tail when pump stops)
    const isDrippingOff = shot.started && !shot.pumping && effectiveFlow > 0.015 && effectiveFlow < 0.55;
    if (isDrippingOff) {
      const spawnRate = 1.6 + effectiveFlow * 7.5; // drops per second
      this.dripSpawnAccum += dt * spawnRate;
      if (this.dripSpawnAccum >= 1.0) {
        this.dripSpawnAccum -= 1.0;
        const slot = this.dripsData.find((d) => !d.active);
        if (slot) {
          slot.active = true;
          slot.y = this.basketY - 0.004;
          slot.vy = -0.06;
          slot.x = (Math.sin(elapsed * 19.3) * 0.5) * 0.0012;
          slot.z = (Math.cos(elapsed * 14.7) * 0.5) * 0.0012;
          slot.size = 0.72 + Math.min(0.45, effectiveFlow * 0.9);
        }
      }
    } else if (!shot.started) {
      this.dripSpawnAccum = 0;
    }

    this.lastImpactSplash *= Math.exp(-dt * 7.0);
    let activeDripCount = 0;
    for (let i = 0; i < this.dripsData.length; i++) {
      const d = this.dripsData[i];
      if (!d.active) continue;
      d.vy -= 9.81 * dt;
      d.y += d.vy * dt;
      if (d.y <= surfaceY + 0.001) {
        d.active = false;
        this.lastImpactSplash = Math.min(0.45, this.lastImpactSplash + 0.25);
        continue;
      }
      const stretch = Math.min(2.4, 1.0 + Math.abs(d.vy) * 1.15);
      this.dummy.position.set(d.x, d.y, d.z);
      this.dummy.scale.set(d.size * 0.85, d.size * stretch, d.size * 0.85);
      this.dummy.updateMatrix();
      this.dripsMesh.setMatrixAt(activeDripCount, this.dummy.matrix);
      activeDripCount++;
    }
    for (let i = activeDripCount; i < this.lastActiveDripCount; i++) {
      this.dripsMesh.setMatrixAt(i, this.zeroMatrix);
    }
    if (activeDripCount > 0 || this.lastActiveDripCount > 0) {
      this.dripsMesh.instanceMatrix.needsUpdate = true;
    }
    this.dripsMesh.visible = activeDripCount > 0;
    this.lastActiveDripCount = activeDripCount;

    // Update 2D crema GPU uniforms (no center impact bright spot when flowRateGps < 0.08)
    const streamImpact =
      (shot.streamStage === 'stream' || shot.streamStage === 'cone') && effectiveFlow >= 0.08
        ? Math.min(1, effectiveFlow / 1.4)
        : 0;
    const activeImpact = Math.max(streamImpact, this.lastImpactSplash);
    this.swirlPhase += dt * (0.35 + activeImpact * 2.2);
    this.cremaUniforms.uTime.value = elapsed;
    this.cremaUniforms.uSwirlPhase.value = this.swirlPhase;
    this.cremaUniforms.uRichness.value = shot.cremaRichness;
    this.cremaUniforms.uColorProgress.value = shot.colorProgress;
    this.cremaUniforms.uImpactIntensity.value = activeImpact;
    this.cremaUniforms.uSettleAge.value = this.settleAgeSec;

    // Update full-basket pre-infusion spotting + converging liquid film (covers entire 53.6mm perforated face)
    const filmCoverage =
      shot.streamStage === 'beads'
        ? Math.min(0.62, Math.max(0, (effectiveSat - 0.32) / 0.42))
        : shot.streamStage === 'cone'
          ? 0.62 + 0.34 * Math.min(1, (effectiveSat - 0.7) / 0.22)
          : shot.streamStage === 'stream'
            ? 0.98
            : 0;
    const spottingActive = shot.started && effectiveSat > 0.08;
    this.basketFilmMesh.visible = spottingActive || filmCoverage > 0.02;
    if (this.basketFilmMesh.visible) {
      this.basketFilmUniforms.uTime.value = elapsed;
      this.basketFilmUniforms.uCoverage.value = filmCoverage;
      this.basketFilmUniforms.uSaturation.value = effectiveSat;
      this.basketFilmUniforms.uDistributionEvenness.value = this.distributionEvenness;
      this.basketFilmUniforms.uChannelAngle.value = shot.channelAngleRad;
      this.basketFilmUniforms.uColorProgress.value = shot.colorProgress;
      this.basketFilmUniforms.uTiger.value = shot.tigerStriping;
    }

    // Update beads across the entire 53.6mm basket floor — outer rings continuously glide inward to feed the cone
    const beadActivity =
      shot.streamStage === 'beads'
        ? Math.min(1, (effectiveSat - 0.3) / 0.38)
        : shot.streamStage === 'cone'
          ? 0.92
          : shot.streamStage === 'stream'
            ? 0.65
            : 0;

    if (beadActivity <= 0.02) {
      if (this.beadsWereVisible) {
        for (let i = 0; i < this.beadsData.length; i++) {
          this.beadsMesh.setMatrixAt(i, this.zeroMatrix);
        }
        this.beadsMesh.instanceMatrix.needsUpdate = true;
        this.beadsMesh.visible = false;
        this.beadsWereVisible = false;
      }
    } else {
      const streaming = shot.streamStage === 'stream';
      const coning = shot.streamStage === 'cone';
      this.beadsMesh.visible = true;
      for (let i = 0; i < this.beadsData.length; i++) {
        const b = this.beadsData[i];
        const cycle = (elapsed * (streaming ? 0.52 : 0.28) + b.phase * 0.16) % 1;
        const r = streaming || coning
          ? b.baseRadius * (1.0 - cycle * (streaming ? 0.56 : 0.34))
          : b.baseRadius;
        const cycleFade = streaming || coning ? Math.sin(cycle * Math.PI) : 1.0;
        const swell = b.size * beadActivity * (0.68 + 0.38 * cycleFade) * (0.85 + 0.18 * Math.sin(elapsed * 5.2 + b.phase));
        const rNorm = Math.min(1, r / 0.0265);
        const bellyDrop = (1 - rNorm) * (1 - rNorm) * 0.0022 * filmCoverage;
        this.dummy.position.set(
          Math.cos(b.baseAngle) * r,
          this.basketY - 0.0007 * swell - bellyDrop,
          Math.sin(b.baseAngle) * r,
        );
        this.dummy.scale.set(swell * 1.15, swell * 1.1, swell * 1.15);
        this.dummy.updateMatrix();
        this.beadsMesh.setMatrixAt(i, this.dummy.matrix);
      }
      this.beadsMesh.instanceMatrix.needsUpdate = true;
      this.beadsWereVisible = true;
    }

    // Update main honey-like stream + post-shot mouse-tail thinning driven by flowRateGps
    const showStream =
      (shot.streamStage === 'cone' || shot.streamStage === 'stream') && effectiveFlow > 0.08;
    this.streamMesh.visible = showStream;
    if (showStream) {
      const fullDrop = Math.max(0.01, this.basketY - surfaceY);
      const isTailDecay = !shot.pumping;
      const tailFactor = isTailDecay ? Math.min(1, Math.max(0, (effectiveFlow - 0.08) / 0.65)) : 1.0;
      const reach = isTailDecay
        ? 0.35 + 0.65 * Math.sqrt(tailFactor)
        : shot.streamStage === 'cone'
          ? 0.22 + 0.78 * Math.min(1, (effectiveSat - 0.72) / 0.2)
          : 1.0;
      const len = fullDrop * reach;

      this.streamMesh.position.set(0, this.basketY - len, 0);
      this.streamUniforms.uTime.value = elapsed;
      this.streamUniforms.uLength.value = len;
      this.streamUniforms.uColorProgress.value = shot.colorProgress;
      this.streamUniforms.uTiger.value = shot.tigerStriping;

      // Healthy viscous stream (~2.9mm tail) thinning gracefully to a fine mouse-tail (~0.65mm) as flow decays
      const flowScale = Math.min(1.28, Math.max(0.24, Math.sqrt(effectiveFlow / 1.4)));
      const thinFromChannel = 1 - shot.channeling * 0.42;
      this.streamUniforms.uStreamRadius.value = 0.00285 * flowScale * thinFromChannel;
      const baseFlare = shot.streamStage === 'cone' ? 0.0176 : 0.0168;
      this.streamUniforms.uConeFlare.value =
        baseFlare * (0.28 + 0.72 * tailFactor) * (1 - shot.channeling * 0.32);
      this.streamUniforms.uWobble.value = (0.00042 + shot.channeling * 0.00145) * (0.5 + 0.5 * tailFactor);
    }

    // Update channeling sideways spurting jets
    const showJets = shot.channeling > 0.2 && showStream && shot.pumping;
    this.jetUniforms.uTime.value = elapsed;
    this.jetUniforms.uOpacity.value = showJets
      ? Math.min(0.92, (shot.channeling - 0.18) * 1.4)
      : 0;

    for (let j = 0; j < this.jetMeshes.length; j++) {
      const mesh = this.jetMeshes[j];
      mesh.visible = showJets && (j === 0 || shot.channeling > 0.48);
      if (mesh.visible) {
        const jitter = Math.sin(elapsed * 42 + j * 3.1) * 0.06;
        mesh.rotation.y = shot.channelAngleRad + j * 0.35 + jitter;
        const sc = 0.75 + 0.35 * Math.min(1, shot.channeling);
        mesh.scale.set(sc, 1.0, sc);
      }
    }

    // Update budget-gated steam ribbons anchored dynamically to the actual current liquid/crema top Y
    const heatFactor = shot.yieldGrams > 2.0 ? Math.min(1, (shot.yieldGrams - 2.0) / 14.0) : 0;
    const coolFade = Math.exp(-this.settleAgeSec / 75);
    this.lastSteamBaseOpacity = heatFactor * coolFade * 0.16;
    const steamOpacity = this.lastSteamBaseOpacity * this.steamIntensity;
    const steamActive = this.steamIntensity > 0.005 && steamOpacity > 0.005;
    const ribbonBaseY = surfaceY + 0.002;
    for (let i = 0; i < this.steamRibbons.length; i++) {
      const r = this.steamRibbons[i];
      r.mesh.visible = steamActive;
      if (steamActive) {
        r.mesh.position.y = ribbonBaseY;
        r.uniforms.uTime.value = elapsed;
        r.uniforms.uOpacity.value = steamOpacity * (i === 0 ? 1.0 : 0.82);
      } else {
        r.uniforms.uOpacity.value = 0;
      }
    }
  }

  reset(): void {
    this.streamMesh.visible = false;
    this.basketFilmMesh.visible = false;
    this.espressoBodyMesh.visible = false;
    this.cremaMesh.visible = false;
    this.cremaMeniscusMesh.visible = false;
    this.condensationMesh.visible = false;
    this.condensationUniforms.uOpacity.value = 0;
    if (this.beadsWereVisible) {
      for (let i = 0; i < this.beadsData.length; i++) {
        this.beadsMesh.setMatrixAt(i, this.zeroMatrix);
      }
      this.beadsMesh.instanceMatrix.needsUpdate = true;
      this.beadsWereVisible = false;
    }
    this.beadsMesh.visible = false;
    this.retireDrips();
    this.lastSteamBaseOpacity = 0;
    for (const r of this.steamRibbons) {
      r.mesh.visible = false;
      r.uniforms.uOpacity.value = 0;
    }
    for (const j of this.jetMeshes) j.visible = false;
    this.swirlPhase = 0;
    this.settleAgeSec = 0;
    this.lastImpactSplash = 0;
    this.cremaUniforms.uSettleAge.value = 0;
    this.espressoBodyUniforms.uSettleAge.value = 0;
  }
}
