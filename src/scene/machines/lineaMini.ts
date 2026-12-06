import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import {
  createAnodizedBlackMaterial,
  createBrushedSteelMaterial,
  createChromeMaterial,
  createMatteBlackBodyMaterial,
  createRectContactShadowMaterial,
  createWalnutMaterial,
} from '../materials';
import { createAnalogGauge, disposeObjectTree, mergeStaticGeometries, type MachineRig } from './types';

/**
 * La Marzocco Linea Mini homage:
 * - Stout, low-slung box-and-stepped-front silhouette
 * - Warm matte ivory/cream painted side & rear panels + stepped upper brow
 * - Brushed stainless recessed front apron & drip tray
 * - Integrated low-profile saturated group head (NO tall E61 chrome bell)
 * - Iconic top horizontal brew paddle + twin warm barista downlight LEDs
 * - Dual live-needle analog gauges (Brew & Steam)
 */
export function createLineaMiniRig(): MachineRig {
  const root = new THREE.Group();
  root.name = 'machine-linea-mini';

  // Signature warm matte ivory/cream powder-coated steel panels
  const matteIvory = new THREE.MeshPhysicalMaterial({
    color: 0xe8dfd0,
    roughness: 0.44,
    metalness: 0.04,
    clearcoat: 0.22,
    clearcoatRoughness: 0.36,
  });
  const brushedFront = createBrushedSteelMaterial({
    tint: 0xc2beb7,
    baseRoughness: 0.27,
    anisotropy: 0,
  });
  const grateBrushed = createBrushedSteelMaterial({
    tint: 0x9b9790,
    baseRoughness: 0.36,
    anisotropy: 0,
    envMapIntensity: 0.65,
  });
  const chrome = createChromeMaterial();
  const darkMetal = createAnodizedBlackMaterial();
  const matteBlack = createMatteBlackBodyMaterial();
  const walnut = createWalnutMaterial();
  const rectShadow = createRectContactShadowMaterial(0.58);
  const crimsonAccent = new THREE.MeshStandardMaterial({
    color: 0x9e241b,
    roughness: 0.38,
    metalness: 0.15,
  });
  const espressoCeramic = new THREE.MeshPhysicalMaterial({
    color: 0x261e19,
    roughness: 0.24,
    metalness: 0.0,
    clearcoat: 0.55,
    clearcoatRoughness: 0.18,
  });
  const sageCeramic = new THREE.MeshPhysicalMaterial({
    color: 0x8ea08d,
    roughness: 0.24,
    metalness: 0.0,
    clearcoat: 0.58,
    clearcoatRoughness: 0.16,
  });

  // Grounded contact shadow under the wider, low-slung Linea Mini chassis
  const machineShadow = new THREE.Mesh(new THREE.PlaneGeometry(0.41, 0.54), rectShadow);
  machineShadow.rotation.x = -Math.PI / 2;
  machineShadow.position.set(0, -0.0247, -0.145);
  root.add(machineShadow);

  // Rear / main stout box body in matte ivory (wider & lower than E61)
  const mainBody = new THREE.Mesh(new RoundedBoxGeometry(0.354, 0.304, 0.315, 3, 0.005), matteIvory);
  mainBody.position.set(0, 0.127, -0.235);
  mainBody.receiveShadow = true;
  root.add(mainBody);

  // Side cheek vertical matte-ivory wing panels stepping forward past the stainless splashback (merged into 1 draw)
  const leftWingGeo = new RoundedBoxGeometry(0.026, 0.304, 0.095, 3, 0.004);
  leftWingGeo.translate(-0.164, 0.127, -0.055);
  const rightWingGeo = new RoundedBoxGeometry(0.026, 0.304, 0.095, 3, 0.004);
  rightWingGeo.translate(0.164, 0.127, -0.055);
  const sideWings = new THREE.Mesh(mergeStaticGeometries([leftWingGeo, rightWingGeo]), matteIvory);
  root.add(sideWings);

  // Recessed brushed stainless steel front apron / splashback (signature Linea contrast!)
  const frontApron = new THREE.Mesh(new RoundedBoxGeometry(0.306, 0.22, 0.012, 2, 0.002), brushedFront);
  frontApron.position.set(0, 0.095, -0.075);
  frontApron.receiveShadow = true;
  root.add(frontApron);

  // Iconic stepped upper brow overhanging the saturated group head
  const upperBrow = new THREE.Mesh(new RoundedBoxGeometry(0.354, 0.092, 0.168, 3, 0.005), matteIvory);
  upperBrow.position.set(0, 0.232, -0.062);
  upperBrow.castShadow = true;
  upperBrow.receiveShadow = true;
  root.add(upperBrow);

  // Brushed stainless face insert across the stepped upper brow
  const browFace = new THREE.Mesh(new RoundedBoxGeometry(0.286, 0.068, 0.006, 2, 0.002), brushedFront);
  browFace.position.set(0, 0.232, 0.021);
  root.add(browFace);

  // Signature Linea red/black center emblem badge on the upper brow
  const emblemBack = new THREE.Mesh(new RoundedBoxGeometry(0.044, 0.013, 0.003, 2, 0.001), matteBlack);
  emblemBack.position.set(0, 0.254, 0.025);
  const emblemStripe = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.0045, 0.0034), crimsonAccent);
  emblemStripe.position.set(0, 0.254, 0.0252);
  root.add(emblemBack, emblemStripe);

  // Authentic clean flush brushed stainless top cup warmer deck (no E61 rails on Linea Mini)
  const cupTray = new THREE.Mesh(new RoundedBoxGeometry(0.32, 0.006, 0.295, 2, 0.0015), brushedFront);
  cupTray.position.set(0, 0.281, -0.228);
  cupTray.receiveShadow = true;
  root.add(cupTray);

  // 2 stoneware cups warming on the low top deck
  const demiGeo = new THREE.CylinderGeometry(0.025, 0.029, 0.046, 28);
  const cup1 = new THREE.Mesh(demiGeo, sageCeramic);
  cup1.position.set(-0.068, 0.306, -0.22);
  const cup2 = new THREE.Mesh(demiGeo, espressoCeramic);
  cup2.position.set(0.052, 0.306, -0.235);
  root.add(cup1, cup2);

  // INTEGRATED LOW-PROFILE SATURATED GROUP HEAD (distinctly NO tall E61 chrome bell!)
  // Sits flush beneath the stepped upper brow, aligning gasket to exact y = 0.137
  const groupHousing = new THREE.Mesh(
    new THREE.CylinderGeometry(0.044, 0.045, 0.044, 48),
    brushedFront,
  );
  groupHousing.position.set(0, 0.164, 0);
  groupHousing.castShadow = false;
  groupHousing.receiveShadow = true;
  root.add(groupHousing);

  // Polished chrome lower group lip & dark rubber gasket at y = 0.137
  const groupLip = new THREE.Mesh(new THREE.CylinderGeometry(0.0435, 0.041, 0.007, 48), chrome);
  groupLip.position.set(0, 0.141, 0);
  root.add(groupLip);

  const gasket = new THREE.Mesh(new THREE.TorusGeometry(0.0355, 0.0022, 12, 48), darkMetal);
  gasket.rotation.x = Math.PI / 2;
  gasket.position.y = 0.137;
  root.add(gasket);

  // Saturated group stainless rear bridge tucking back into the stepped brow
  const groupBridge = new THREE.Mesh(new THREE.BoxGeometry(0.084, 0.044, 0.064), brushedFront);
  groupBridge.position.set(0, 0.165, -0.042);
  root.add(groupBridge);

  // ICONIC WIDE HORIZONTAL TOP BREW PADDLE (mounted in the center of the stepped brow above the group)
  const paddleEscutcheon = new THREE.Mesh(
    new RoundedBoxGeometry(0.114, 0.013, 0.018, 2, 0.002),
    matteBlack,
  );
  paddleEscutcheon.position.set(0, 0.218, 0.022);
  root.add(paddleEscutcheon);

  const brewPaddlePivot = new THREE.Group();
  brewPaddlePivot.position.set(0, 0.218, 0.022);

  const paddleShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.0065, 0.0065, 0.018, 20), chrome);
  paddleShaft.position.y = 0.003;
  brewPaddlePivot.add(paddleShaft);

  // Wide horizontal La Marzocco spatula-style blade + broad walnut fingertip paddle
  const paddleArm = new THREE.Mesh(new RoundedBoxGeometry(0.028, 0.006, 0.044, 2, 0.002), chrome);
  paddleArm.position.set(0, 0.002, 0.022);
  brewPaddlePivot.add(paddleArm);

  const paddleHandle = new THREE.Mesh(new RoundedBoxGeometry(0.048, 0.011, 0.024, 3, 0.0035), walnut);
  paddleHandle.position.set(0, 0.002, 0.045);
  brewPaddlePivot.add(paddleHandle);
  root.add(brewPaddlePivot);

  // TWIN WARM BARISTA DOWNLIGHT LEDs flanking the saturated group head (merged bezels & lenses)
  const ledLensMat = new THREE.MeshBasicMaterial({ color: 0xffe4bd });
  const ledBezelGeos: THREE.BufferGeometry[] = [];
  const ledLensGeos: THREE.BufferGeometry[] = [];
  for (const lx of [-0.062, 0.062]) {
    const bezelGeo = new THREE.CylinderGeometry(0.0065, 0.0065, 0.004, 20);
    bezelGeo.translate(lx, 0.186, -0.016);
    ledBezelGeos.push(bezelGeo);
    const lensGeo = new THREE.CircleGeometry(0.0048, 20);
    lensGeo.rotateX(Math.PI / 2);
    lensGeo.translate(lx, 0.1838, -0.016);
    ledLensGeos.push(lensGeo);
  }
  root.add(
    new THREE.Mesh(mergeStaticGeometries(ledBezelGeos), chrome),
    new THREE.Mesh(mergeStaticGeometries(ledLensGeos), ledLensMat),
  );
  // Subtle warm downward barista wash light (no shadow map cost)
  const baristaDownlight = new THREE.PointLight(0xffd299, 0.42, 0.32, 1.8);
  baristaDownlight.position.set(0, 0.178, -0.012);
  root.add(baristaDownlight);

  // Small iconic amber/green indicator jewels on the left side of the upper brow
  const powerLed = new THREE.Mesh(
    new THREE.SphereGeometry(0.0028, 12, 10),
    new THREE.MeshBasicMaterial({ color: 0xe85a38 }),
  );
  powerLed.position.set(-0.088, 0.244, 0.025);
  const readyLed = new THREE.Mesh(
    new THREE.SphereGeometry(0.0028, 12, 10),
    new THREE.MeshBasicMaterial({ color: 0x76d68c }),
  );
  readyLed.position.set(-0.076, 0.244, 0.025);
  root.add(powerLed, readyLed);

  // Rotary matte-black steam & hot-water knobs (merged into 1 draw)
  const makeKnobGeo = (x: number) => {
    const g = new THREE.CylinderGeometry(0.019, 0.016, 0.02, 28);
    g.rotateX(Math.PI / 2);
    g.translate(x, 0.232, 0.032);
    return g;
  };
  const rotaryKnobs = new THREE.Mesh(
    mergeStaticGeometries([makeKnobGeo(-0.126), makeKnobGeo(0.126)]),
    matteBlack,
  );

  // Chrome knob caps + steam ball joint + hot-water tip merged into 1 draw
  const makeCapGeo = (x: number) => {
    const g = new THREE.CylinderGeometry(0.008, 0.008, 0.003, 20);
    g.rotateX(Math.PI / 2);
    g.translate(x, 0.232, 0.043);
    return g;
  };
  const steamJointGeo = new THREE.SphereGeometry(0.01, 18, 14);
  steamJointGeo.translate(-0.128, 0.184, -0.042);
  const waterTipGeo = new THREE.CylinderGeometry(0.0062, 0.0056, 0.015, 20);
  waterTipGeo.translate(0.128, 0.088, -0.004);
  const chromeFittings = new THREE.Mesh(
    mergeStaticGeometries([makeCapGeo(-0.126), makeCapGeo(0.126), steamJointGeo, waterTipGeo]),
    chrome,
  );

  const steamCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.128, 0.184, -0.042),
    new THREE.Vector3(-0.136, 0.122, -0.018),
    new THREE.Vector3(-0.132, 0.064, 0.015),
    new THREE.Vector3(-0.126, 0.034, 0.026),
  ]);
  const steamPipe = new THREE.Mesh(new THREE.TubeGeometry(steamCurve, 28, 0.0045, 16, false), chrome);
  // Coaxial rubber burn-guard sleeve aligned strictly along the steam wand tangent
  const steamSleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.0062, 0.0062, 0.032, 18), matteBlack);
  const sleevePos = steamCurve.getPointAt(0.36);
  const sleeveTan = steamCurve.getTangentAt(0.36).normalize();
  steamSleeve.position.copy(sleevePos);
  steamSleeve.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), sleeveTan);

  // Flared 4-hole steam nozzle tip aligned at the end of the wand
  const steamTip = new THREE.Mesh(new THREE.CylinderGeometry(0.0048, 0.0066, 0.012, 16), chrome);
  const tipPos = steamCurve.getPointAt(1.0);
  const tipTan = steamCurve.getTangentAt(1.0).normalize();
  steamTip.position.copy(tipPos);
  steamTip.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), tipTan);

  const waterCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.128, 0.184, -0.042),
    new THREE.Vector3(0.128, 0.132, -0.016),
    new THREE.Vector3(0.128, 0.094, -0.004),
  ]);
  const waterSpout = new THREE.Mesh(new THREE.TubeGeometry(waterCurve, 20, 0.0042, 16, false), chrome);
  root.add(rotaryKnobs, chromeFittings, steamPipe, steamSleeve, steamTip, waterSpout);

  // Dual live-needle dark-dial gauges mounted cleanly on the brushed stainless front apron
  const brewGauge = createAnalogGauge({
    title: 'BREW BAR',
    maxVal: 16,
    greenRange: [8, 10],
    radius: 0.022,
    darkFace: true,
    bezelMaterial: chrome,
    capMaterial: chrome,
    needleColor: 0xf06b42,
  });
  brewGauge.group.position.set(-0.088, 0.124, -0.068);
  root.add(brewGauge.group);

  const steamGauge = createAnalogGauge({
    title: 'STEAM',
    maxVal: 2.5,
    greenRange: [1.0, 1.5],
    radius: 0.022,
    darkFace: true,
    bezelMaterial: chrome,
    capMaterial: chrome,
    needleColor: 0xf06b42,
  });
  steamGauge.group.position.set(0.088, 0.124, -0.068);
  root.add(steamGauge.group);

  // Clean brushed stainless drip tray basin + instanced slotted grate (exact y = 0 top)
  const basin = new THREE.Mesh(new RoundedBoxGeometry(0.354, 0.025, 0.182, 2, 0.003), darkMetal);
  basin.position.set(0, -0.014, 0.016);
  basin.receiveShadow = true;
  root.add(basin);

  const frontLip = new THREE.Mesh(new RoundedBoxGeometry(0.356, 0.027, 0.01, 2, 0.002), brushedFront);
  frontLip.position.set(0, -0.013, 0.108);
  root.add(frontLip);

  const barGeo = new RoundedBoxGeometry(0.33, 0.0028, 0.0065, 2, 0.0008);
  const barInstanced = new THREE.InstancedMesh(barGeo, grateBrushed, 15);
  barInstanced.receiveShadow = true;
  const barMat = new THREE.Matrix4();
  for (let idx = 0; idx < 15; idx++) {
    const i = idx - 7;
    barMat.makeTranslation(0, -0.001, 0.012 + i * 0.0115);
    barInstanced.setMatrixAt(idx, barMat);
  }
  barInstanced.instanceMatrix.needsUpdate = true;
  root.add(barInstanced);

  const leftRailGeo = new THREE.BoxGeometry(0.012, 0.003, 0.17);
  leftRailGeo.translate(-0.165, -0.001, 0.012);
  const rightRailGeo = new THREE.BoxGeometry(0.012, 0.003, 0.17);
  rightRailGeo.translate(0.165, -0.001, 0.012);
  const sideRails = new THREE.Mesh(mergeStaticGeometries([leftRailGeo, rightRailGeo]), grateBrushed);
  root.add(sideRails);

  let controlVisual = 0;
  let brewNeedleBar = 0;
  let brewNeedleVel = 0;
  let steamNeedleBar = 1.4;
  let lastGaugeElapsed = -1;

  const applyControl = (v: number) => {
    // Classic Linea Mini horizontal brew paddle pivots smoothly from left (-0.48) to right (+0.48)
    brewPaddlePivot.rotation.y = -0.48 + v * 0.96;
  };
  applyControl(0);
  brewGauge.setNeedle(0);
  steamGauge.setNeedle(1.4 / 2.5);

  return {
    id: 'linea-mini',
    root,
    setControl(active01: number) {
      const target = Math.max(0, Math.min(1, active01));
      controlVisual += (target - controlVisual) * 0.24;
      if (Math.abs(target - controlVisual) < 0.002) controlVisual = target;
      applyControl(controlVisual);
    },
    setGauge(brewBar: number, steamBar: number, pulseAmp: number, elapsed: number) {
      const dt = lastGaugeElapsed < 0 ? 0.016 : Math.max(0.001, Math.min(0.05, elapsed - lastGaugeElapsed));
      lastGaugeElapsed = elapsed;

      // Rotary pump is silky-smooth with minimal pressure ripple
      const ripple = pulseAmp > 0.001 ? Math.sin(elapsed * 32.0) * pulseAmp : 0;
      const targetBrew = Math.max(0, Math.min(16, brewBar + ripple));

      const stiffness = 140;
      const damping = 22;
      const accel = (targetBrew - brewNeedleBar) * stiffness - brewNeedleVel * damping;
      brewNeedleVel += accel * dt;
      brewNeedleBar = Math.max(0, Math.min(16, brewNeedleBar + brewNeedleVel * dt));

      const targetSteam = Math.max(0, Math.min(2.5, steamBar));
      steamNeedleBar += (targetSteam - steamNeedleBar) * Math.min(1, dt * 6);

      brewGauge.setNeedle(brewNeedleBar / 16);
      steamGauge.setNeedle(steamNeedleBar / 2.5);
    },
    dispose() {
      disposeObjectTree(root);
    },
  };
}
