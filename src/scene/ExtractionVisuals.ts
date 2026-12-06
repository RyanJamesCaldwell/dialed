import * as THREE from 'three';
import { MeshPhysicalNodeMaterial } from 'three/webgpu';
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
  pow,
} from 'three/tsl';
import type { ShotState } from '../sim/extraction';
import { EspressoScene } from './EspressoScene';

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

/**
 * Animated TSL material for the full-basket converging liquid film & radial rivulets
 * clinging to the entire 53.6mm perforated underside and feeding inward into the cone.
 */
function createBasketFilmMaterial() {
  const uTime = uniform(0.0);
  const uCoverage = uniform(0.0);
  const uColorProgress = uniform(0.35);
  const uTiger = uniform(0.8);

  const mat = new MeshPhysicalNodeMaterial();

  // CircleGeometry lies in XY before rotateX(+PI/2) or we orient directly:
  // Use UV centered in [-1, 1] -> r in [0, 1], theta in [-PI, PI]
  const centered = uv().sub(vec2(0.5, 0.5)).mul(2.0);
  const r = length(centered);
  const theta = atan(centered.y, centered.x);

  // Inward-flowing radial veins streaming from the outer perimeter (r -> 1) into the center (r -> 0)
  const inflowR = r.mul(4.5).add(uTime.mul(1.85));
  const rivulet1 = fbm(vec2(theta.mul(2.4), inflowR));
  const rivulet2 = noise2D(vec2(theta.mul(6.5).add(sin(r.mul(7.0)).mul(0.6)), inflowR.mul(1.65)));
  const radialStreaks = sin(theta.mul(11.0).add(rivulet1.mul(4.2))).mul(0.5).add(0.5);

  // Subtle bulging liquid dome hanging downward from the basket underside (local +Z before rotateX(PI/2) -> world -Y)
  const edgeFade = smoothstep(1.0, 0.72, r);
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
  mat.colorNode = mix(baseCol, goldenCrema, veinMask.mul(0.82)).mul(edgeDarken);

  // Organic scalloped wet edge so liquid visibly coalesces across the full perforated face
  const organicEdge = smoothstep(
    float(1.02),
    float(0.62),
    r.sub(rivulet1.mul(0.18)).add(float(1.0).sub(uCoverage).mul(0.65)),
  );
  mat.opacityNode = clamp(organicEdge.mul(uCoverage).mul(1.15), 0.0, 0.96);
  mat.transparent = true;
  mat.roughnessNode = mix(float(0.05), float(0.14), veinMask);
  mat.metalnessNode = float(0.02);
  mat.clearcoat = 1.0;
  mat.clearcoatRoughness = 0.04;
  mat.ior = 1.38;

  return {
    material: mat,
    uTime,
    uCoverage,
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
  const shoulderMask = smoothstep(0.56, 0.86, t).mul(smoothstep(1.0, 0.92, t));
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
  // Clamp cleanly inside the 0.0256m inner perforated rim so liquid never overhangs the steel basket
  const radius = clamp(rawRadius.mul(float(1.0).add(lobe)), float(0.0012), float(0.0254));

  // Noise-driven lateral wobble (zero at basket attachment, gentle organic sway mid-stream)
  const wobbleMask = smoothstep(1.0, 0.72, t).mul(smoothstep(0.0, 0.14, t));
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
  const darkVein = smoothstep(0.55, 0.24, stripeNoise.mul(0.66).add(fineStreak.mul(0.34)));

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
 * 2D GPU-simulated crema surface inside the espresso glass opening.
 * Models radial outward advection from the landing stream, vortex swirl,
 * tiger-striped hazelnut marbling, and blonding fade.
 */
function createCremaMaterial() {
  const uTime = uniform(0.0);
  const uSwirlPhase = uniform(0.0);
  const uRichness = uniform(0.85);
  const uColorProgress = uniform(0.35);
  const uImpactIntensity = uniform(0.0);

  const mat = new MeshPhysicalNodeMaterial();

  const centered = uv().sub(vec2(0.5, 0.5)).mul(2.0);
  const r = length(centered);
  const theta = atan(centered.y, centered.x);

  // Vortex swirl stronger near center where stream lands
  const swirlAngle = theta.add(uSwirlPhase.mul(float(1.4).sub(r.mul(0.85))));
  // Outward radial flow away from stream landing point
  const advectedR = r.sub(uTime.mul(0.28).mul(uImpactIntensity.mul(0.7).add(0.3)));

  const swirlUV = vec2(cos(swirlAngle).mul(r), sin(swirlAngle).mul(r));
  const marble1 = fbm(swirlUV.mul(3.4).add(vec2(advectedR.mul(1.8), uSwirlPhase.mul(0.25))));
  const marble2 = fbm(swirlUV.mul(7.5).sub(vec2(uSwirlPhase.mul(0.4), advectedR.mul(2.5))));
  const microFoam = noise2D(uv().mul(85.0).add(vec2(uTime.mul(0.2), 0.0)));

  // Concentric impact ripple rings right around center when stream is hitting
  const ripple = sin(r.mul(34.0).sub(uTime.mul(18.0)))
    .mul(smoothstep(0.65, 0.0, r))
    .mul(uImpactIntensity)
    .mul(0.18);

  const darkTiger = vec3(0.028, 0.009, 0.002);
  const richHazelnut = vec3(0.165, 0.064, 0.015);
  const goldenCream = vec3(0.32, 0.155, 0.042);
  const paleBlond = vec3(0.52, 0.34, 0.15);

  const band = clamp(marble1.mul(0.62).add(marble2.mul(0.38)).add(ripple), 0.0, 1.0);
  const cremaBase = mix(darkTiger, richHazelnut, smoothstep(0.28, 0.62, band));
  const cremaHighlight = mix(cremaBase, goldenCream, smoothstep(0.62, 0.86, band));

  // Center impact brightens slightly with aerated golden microfoam; edges darken subtly (meniscus)
  const centerFoam = smoothstep(0.32, 0.0, r).mul(uImpactIntensity).mul(0.28);
  const blondMix = smoothstep(0.76, 1.0, uColorProgress).mul(0.45);
  const richMix = mix(paleBlond, cremaHighlight, clamp(uRichness, 0.25, 1.0));
  const finalCol = mix(richMix, paleBlond, blondMix.max(centerFoam))
    .mul(float(0.86).add(microFoam.mul(0.22)))
    .mul(mix(float(1.0), float(0.62), smoothstep(0.72, 1.0, r)));

  mat.colorNode = finalCol;
  mat.roughnessNode = mix(float(0.54), float(0.34), uImpactIntensity.mul(smoothstep(0.5, 0.0, r)));
  mat.metalnessNode = float(0.0);
  mat.clearcoat = 0.14;
  mat.clearcoatRoughness = 0.34;

  return {
    material: mat,
    uTime,
    uSwirlPhase,
    uRichness,
    uColorProgress,
    uImpactIntensity,
  };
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

interface BeadData {
  baseAngle: number;
  baseRadius: number;
  phase: number;
  size: number;
}

export class ExtractionVisuals {
  readonly group = new THREE.Group();

  private beadsMesh: THREE.InstancedMesh;
  private beadsData: BeadData[] = [];
  private dummy = new THREE.Object3D();

  private basketFilmMesh: THREE.Mesh;
  private basketFilmUniforms: ReturnType<typeof createBasketFilmMaterial>;

  private streamMesh: THREE.Mesh;
  private streamUniforms: ReturnType<typeof createStreamMaterial>;

  private espressoBodyMesh: THREE.Mesh;
  private cremaMeniscusMesh: THREE.Mesh;
  private cremaMesh: THREE.Mesh;
  private cremaUniforms: ReturnType<typeof createCremaMaterial>;

  private jetMeshes: THREE.Mesh[] = [];
  private jetUniforms: ReturnType<typeof createChannelJetMaterial>;

  private swirlPhase = 0;
  private beadsWereVisible = true;

  // Inner glass dimensions matching EspressoScene cup geometry
  private readonly liquidBottomY = EspressoScene.CUP_BASE_Y + 0.0102;
  private readonly liquidMaxHeight = EspressoScene.CUP_HEIGHT - 0.015;
  private readonly basketY = EspressoScene.BASKET_BOTTOM_Y;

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
        bIdx++;
      }
    }
    this.group.add(this.beadsMesh);

    // 1b. Full-basket converging wet liquid film & radial rivulets clinging across the 53.6mm underside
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

    // 3. Rising espresso liquid body inside glass cup:
    //    deep opaque obsidian-mahogany heart transitioning into a rich 5mm hazelnut crema band at the top!
    const bodyGeo = new THREE.CylinderGeometry(0.0256, 0.0214, 1.0, 48, 8, false);
    bodyGeo.translate(0, 0.5, 0);
    const bodyMat = new MeshPhysicalNodeMaterial();
    const h = clamp(uv().y, 0.0, 1.0);
    const espressoHeart = vec3(0.018, 0.005, 0.0015);
    const espressoRim = vec3(0.055, 0.018, 0.0045);
    const cremaBand = vec3(0.24, 0.105, 0.024);
    const midGrad = mix(espressoHeart, espressoRim, smoothstep(0.55, 0.84, h));
    bodyMat.colorNode = mix(midGrad, cremaBand, smoothstep(0.83, 0.98, h));
    bodyMat.roughnessNode = mix(float(0.14), float(0.42), smoothstep(0.84, 0.98, h));
    bodyMat.metalnessNode = float(0.0);
    bodyMat.clearcoat = 0.28;
    bodyMat.clearcoatRoughness = 0.18;
    bodyMat.envMapIntensity = 0.35;
    this.espressoBodyMesh = new THREE.Mesh(bodyGeo, bodyMat);
    this.espressoBodyMesh.position.y = this.liquidBottomY;
    this.espressoBodyMesh.visible = false;
    this.group.add(this.espressoBodyMesh);

    // Subtle warm golden-hazelnut meniscus ring hugging the inner glass wall at the crema line
    const meniscusMat = new THREE.MeshPhysicalMaterial({
      color: 0x6b3210,
      roughness: 0.28,
      metalness: 0.0,
      clearcoat: 0.6,
      clearcoatRoughness: 0.15,
      envMapIntensity: 0.45,
    });
    this.cremaMeniscusMesh = new THREE.Mesh(new THREE.TorusGeometry(0.0252, 0.0009, 10, 48), meniscusMat);
    this.cremaMeniscusMesh.rotation.x = Math.PI / 2;
    this.cremaMeniscusMesh.position.y = this.liquidBottomY;
    this.cremaMeniscusMesh.visible = false;
    this.group.add(this.cremaMeniscusMesh);

    // 4. 2D GPU-simulated crema surface disc sitting atop the liquid level
    const cremaGeo = new THREE.CircleGeometry(0.0256, 48);
    cremaGeo.rotateX(-Math.PI / 2);
    this.cremaUniforms = createCremaMaterial();
    this.cremaMesh = new THREE.Mesh(cremaGeo, this.cremaUniforms.material);
    this.cremaMesh.position.y = this.liquidBottomY;
    this.cremaMesh.visible = false;
    this.group.add(this.cremaMesh);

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

  update(shot: ShotState, dt: number, elapsed: number, basketWetnessUniform?: { value: number }): void {
    // Update basket wetness
    if (basketWetnessUniform) {
      const targetWet = shot.started ? Math.min(1, shot.saturation * 1.35) : 0;
      basketWetnessUniform.value += (targetWet - basketWetnessUniform.value) * Math.min(1, dt * 6);
    }

    // Fill level in cup (0..1 for 0..56g)
    const fillFrac = Math.min(1, shot.yieldGrams / 56);
    const liquidHeight = Math.max(0.0001, fillFrac * this.liquidMaxHeight);
    const surfaceY = this.liquidBottomY + liquidHeight;

    // Taper radius of liquid/crema to hug the glass inner wall accurately
    const innerRadius = 0.0218 + fillFrac * 0.0044;

    if (shot.yieldGrams > 0.2) {
      this.espressoBodyMesh.visible = true;
      this.espressoBodyMesh.scale.set(innerRadius / 0.0258, liquidHeight, innerRadius / 0.0258);

      const cremaScale = innerRadius / 0.0258;
      this.cremaMesh.visible = true;
      this.cremaMesh.position.y = surfaceY + 0.0004;
      this.cremaMesh.scale.set(cremaScale, 1, cremaScale);

      this.cremaMeniscusMesh.visible = true;
      this.cremaMeniscusMesh.position.y = surfaceY + 0.0002;
      this.cremaMeniscusMesh.scale.set(cremaScale, cremaScale, 1);
    } else {
      this.espressoBodyMesh.visible = false;
      this.cremaMesh.visible = false;
      this.cremaMeniscusMesh.visible = false;
    }

    // Update 2D crema GPU uniforms
    const activeImpact = shot.streamStage === 'stream' || shot.streamStage === 'cone'
      ? Math.min(1, shot.flowRateGps / 1.4)
      : 0;
    this.swirlPhase += dt * (0.4 + activeImpact * 2.2);
    this.cremaUniforms.uTime.value = elapsed;
    this.cremaUniforms.uSwirlPhase.value = this.swirlPhase;
    this.cremaUniforms.uRichness.value = shot.cremaRichness;
    this.cremaUniforms.uColorProgress.value = shot.colorProgress;
    this.cremaUniforms.uImpactIntensity.value = activeImpact;

    // Update full-basket converging liquid film (covers entire 53.6mm perforated face)
    const filmCoverage =
      shot.streamStage === 'beads'
        ? Math.min(0.62, Math.max(0, (shot.saturation - 0.32) / 0.42))
        : shot.streamStage === 'cone'
          ? 0.62 + 0.34 * Math.min(1, (shot.saturation - 0.7) / 0.22)
          : shot.streamStage === 'stream'
            ? 0.98
            : 0;
    this.basketFilmMesh.visible = filmCoverage > 0.02;
    if (this.basketFilmMesh.visible) {
      this.basketFilmUniforms.uTime.value = elapsed;
      this.basketFilmUniforms.uCoverage.value = filmCoverage;
      this.basketFilmUniforms.uColorProgress.value = shot.colorProgress;
      this.basketFilmUniforms.uTiger.value = shot.tigerStriping;
    }

    // Update beads across the entire 53.6mm basket floor — outer rings continuously glide inward to feed the cone
    const beadActivity =
      shot.streamStage === 'beads'
        ? Math.min(1, (shot.saturation - 0.3) / 0.38)
        : shot.streamStage === 'cone'
          ? 0.92
          : shot.streamStage === 'stream'
            ? 0.65
            : 0;

    if (beadActivity <= 0.02) {
      if (this.beadsWereVisible) {
        this.beadsMesh.count = 0;
        this.beadsMesh.visible = false;
        this.beadsWereVisible = false;
      }
    } else {
      const streaming = shot.streamStage === 'stream';
      const coning = shot.streamStage === 'cone';
      this.beadsMesh.count = this.beadsData.length;
      this.beadsMesh.visible = true;
      for (let i = 0; i < this.beadsData.length; i++) {
        const b = this.beadsData[i];
        // During cone/stream, beads cyclically travel inward from their outer perforation ring toward the central cone
        const cycle = (elapsed * (streaming ? 0.52 : 0.28) + b.phase * 0.16) % 1;
        const r = streaming || coning
          ? b.baseRadius * (1.0 - cycle * (streaming ? 0.56 : 0.34))
          : b.baseRadius;
        const cycleFade = streaming || coning ? Math.sin(cycle * Math.PI) : 1.0;
        const swell = b.size * beadActivity * (0.68 + 0.38 * cycleFade) * (0.85 + 0.18 * Math.sin(elapsed * 5.2 + b.phase));
        // Follow the gentle downward liquid belly curvature as droplets converge inward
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

    // Update main honey-like stream + wide full-basket converging cone
    const showStream = shot.streamStage === 'cone' || shot.streamStage === 'stream';
    this.streamMesh.visible = showStream;
    if (showStream) {
      const fullDrop = Math.max(0.01, this.basketY - surfaceY);
      const reach =
        shot.streamStage === 'cone'
          ? 0.22 + 0.78 * Math.min(1, (shot.saturation - 0.72) / 0.2)
          : 1.0;
      const len = fullDrop * reach;

      this.streamMesh.position.set(0, this.basketY - len, 0);
      this.streamUniforms.uTime.value = elapsed;
      this.streamUniforms.uLength.value = len;
      this.streamUniforms.uColorProgress.value = shot.colorProgress;
      this.streamUniforms.uTiger.value = shot.tigerStriping;

      // Healthy viscous stream (~2.9mm tail) fed by a full-basket ~47mm converging meniscus
      const flowScale = Math.min(1.28, Math.max(0.58, Math.sqrt(shot.flowRateGps / 1.4)));
      const thinFromChannel = 1 - shot.channeling * 0.42;
      this.streamUniforms.uStreamRadius.value = 0.00285 * flowScale * thinFromChannel;
      this.streamUniforms.uConeFlare.value =
        (shot.streamStage === 'cone' ? 0.0176 : 0.0168) * (1 - shot.channeling * 0.32);
      this.streamUniforms.uWobble.value = 0.00042 + shot.channeling * 0.00145;
    }

    // Update channeling sideways spurting jets
    const showJets = shot.channeling > 0.2 && showStream;
    this.jetUniforms.uTime.value = elapsed;
    this.jetUniforms.uOpacity.value = showJets
      ? Math.min(0.92, (shot.channeling - 0.18) * 1.4)
      : 0;

    for (let j = 0; j < this.jetMeshes.length; j++) {
      const mesh = this.jetMeshes[j];
      mesh.visible = showJets && (j === 0 || shot.channeling > 0.48);
      if (mesh.visible) {
        const jitter = Math.sin(elapsed * 42 + j * 3.1) * 0.06;
        // Align jet with the shot's channeling clock angle
        mesh.rotation.y = shot.channelAngleRad + j * 0.35 + jitter;
        const sc = 0.75 + 0.35 * Math.min(1, shot.channeling);
        mesh.scale.set(sc, 1.0, sc);
      }
    }
  }

  reset(): void {
    this.streamMesh.visible = false;
    this.espressoBodyMesh.visible = false;
    this.cremaMesh.visible = false;
    for (const j of this.jetMeshes) j.visible = false;
    this.swirlPhase = 0;
  }
}
