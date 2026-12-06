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
 * Lelit Bianca / E61 dual-boiler homage:
 * - Deep dark-brushed stainless chassis with chrome side cheeks & cup rail
 * - Classic exposed chrome E61 thermosyphon mushroom bell
 * - Animated walnut top flow-control paddle + side E61 brew lever
 * - Dual live-needle analog gauges (Brew 0–16 bar, Steam 0–2.5 bar) on damped springs
 */
export function createE61BiancaRig(): MachineRig {
  const root = new THREE.Group();
  root.name = 'machine-e61-bianca';

  const darkBrushed = createBrushedSteelMaterial({
    tint: 0x3b3835,
    baseRoughness: 0.36,
    anisotropy: 0,
  });
  const brushed = createBrushedSteelMaterial({
    tint: 0xa8a49e,
    baseRoughness: 0.28,
    anisotropy: 0,
  });
  const grateBrushed = createBrushedSteelMaterial({
    tint: 0x8f8c86,
    baseRoughness: 0.38,
    anisotropy: 0,
    envMapIntensity: 0.65,
  });
  const chrome = createChromeMaterial();
  const darkMetal = createAnodizedBlackMaterial();
  const matteBlack = createMatteBlackBodyMaterial();
  const walnut = createWalnutMaterial();
  const rectShadow = createRectContactShadowMaterial(0.58);

  const creamCeramic = new THREE.MeshPhysicalMaterial({
    color: 0xe5ddd0,
    roughness: 0.22,
    metalness: 0.0,
    clearcoat: 0.65,
    clearcoatRoughness: 0.14,
  });
  const espressoCeramic = new THREE.MeshPhysicalMaterial({
    color: 0x261e19,
    roughness: 0.24,
    metalness: 0.0,
    clearcoat: 0.55,
    clearcoatRoughness: 0.18,
  });
  const warmBrass = new THREE.MeshStandardMaterial({
    color: 0xb88d4f,
    metalness: 0.88,
    roughness: 0.28,
  });

  // Grounded contact shadow under machine chassis
  const machineShadow = new THREE.Mesh(new THREE.PlaneGeometry(0.39, 0.56), rectShadow);
  machineShadow.rotation.x = -Math.PI / 2;
  machineShadow.position.set(0, -0.0247, -0.15);
  root.add(machineShadow);

  // Full deep dual-boiler E61 espresso machine chassis
  const machineBody = new THREE.Mesh(new RoundedBoxGeometry(0.33, 0.34, 0.34, 3, 0.005), darkBrushed);
  machineBody.position.set(0, 0.145, -0.238);
  machineBody.receiveShadow = true;
  root.add(machineBody);

  // Horizontal panel seam across machine front
  const frontSeam = new THREE.Mesh(new THREE.BoxGeometry(0.312, 0.0025, 0.003), darkMetal);
  frontSeam.position.set(0, 0.214, -0.067);
  root.add(frontSeam);

  // Recessed chrome side cheeks (merged into 1 draw)
  const leftTrimGeo = new RoundedBoxGeometry(0.009, 0.342, 0.344, 2, 0.002);
  leftTrimGeo.translate(-0.164, 0.145, -0.238);
  const rightTrimGeo = new RoundedBoxGeometry(0.009, 0.342, 0.344, 2, 0.002);
  rightTrimGeo.translate(0.164, 0.145, -0.238);
  const sideTrims = new THREE.Mesh(mergeStaticGeometries([leftTrimGeo, rightTrimGeo]), chrome);
  root.add(sideTrims);

  // Brushed stainless cup warmer tray on top of machine
  const cupTray = new THREE.Mesh(new RoundedBoxGeometry(0.31, 0.006, 0.31, 2, 0.0015), brushed);
  cupTray.position.set(0, 0.318, -0.235);
  cupTray.receiveShadow = true;
  root.add(cupTray);

  // 24-segment chrome cup-warmer guard rails (merged into 1 draw)
  const railGeos: THREE.BufferGeometry[] = [];
  for (const [px, pz] of [
    [-0.145, -0.09],
    [0.145, -0.09],
    [-0.145, -0.38],
    [0.145, -0.38],
  ]) {
    const postGeo = new THREE.CylinderGeometry(0.0036, 0.0036, 0.028, 24);
    postGeo.translate(px, 0.334, pz);
    railGeos.push(postGeo);
  }
  const backRailGeo = new THREE.CylinderGeometry(0.0036, 0.0036, 0.295, 24);
  backRailGeo.rotateZ(Math.PI / 2);
  backRailGeo.translate(0, 0.346, -0.38);
  railGeos.push(backRailGeo);
  for (const rx of [-0.145, 0.145]) {
    const sideRailBarGeo = new THREE.CylinderGeometry(0.0036, 0.0036, 0.295, 24);
    sideRailBarGeo.rotateX(Math.PI / 2);
    sideRailBarGeo.translate(rx, 0.346, -0.235);
    railGeos.push(sideRailBarGeo);
  }
  const cupRails = new THREE.Mesh(mergeStaticGeometries(railGeos), chrome);
  root.add(cupRails);

  // 3 ceramic demitasse cups warming upside-down on the top deck (2 cream merged into 1 draw)
  const creamDemi1 = new THREE.CylinderGeometry(0.025, 0.029, 0.048, 28);
  creamDemi1.translate(-0.085, 0.345, -0.22);
  const creamDemi2 = new THREE.CylinderGeometry(0.025, 0.029, 0.048, 28);
  creamDemi2.translate(-0.015, 0.345, -0.25);
  const creamDemis = new THREE.Mesh(mergeStaticGeometries([creamDemi1, creamDemi2]), creamCeramic);
  const darkDemi = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.029, 0.048, 28), espressoCeramic);
  darkDemi.position.set(0.068, 0.345, -0.21);
  root.add(creamDemis, darkDemi);

  // Upper machine overhang housing (static body; bell casts the group overhang shadow)
  const upperBox = new THREE.Mesh(new RoundedBoxGeometry(0.33, 0.1, 0.155, 3, 0.004), darkBrushed);
  upperBox.position.set(0, 0.265, -0.068);
  upperBox.castShadow = false;
  root.add(upperBox);

  // Subtle warm barista LED light bar recessed under the overhang
  const ledStrip = new THREE.Mesh(
    new THREE.BoxGeometry(0.085, 0.003, 0.006),
    new THREE.MeshBasicMaterial({ color: 0xffe0b2 }),
  );
  ledStrip.position.set(0, 0.214, -0.048);
  root.add(ledStrip);

  // Articulated stainless steam wand (left) + hot-water tap (right) + turned walnut valve knobs
  const knobPts = [
    new THREE.Vector2(0.012, 0.0),
    new THREE.Vector2(0.017, 0.003),
    new THREE.Vector2(0.021, 0.009),
    new THREE.Vector2(0.0215, 0.015),
    new THREE.Vector2(0.019, 0.019),
    new THREE.Vector2(0.009, 0.02),
  ];
  const makeKnobGeo = (x: number) => {
    const g = new THREE.LatheGeometry(knobPts, 32);
    g.rotateX(Math.PI / 2);
    g.translate(x, 0.255, 0.019);
    return g;
  };
  const walnutKnobs = new THREE.Mesh(
    mergeStaticGeometries([makeKnobGeo(-0.125), makeKnobGeo(0.125)]),
    walnut,
  );

  // Brass front badge + twin knob end caps merged into 1 draw
  const frontBadgeGeo = new RoundedBoxGeometry(0.056, 0.011, 0.003, 2, 0.001);
  frontBadgeGeo.translate(0, 0.296, 0.01);
  const makeBrassCapGeo = (x: number) => {
    const g = new THREE.CylinderGeometry(0.0085, 0.0085, 0.003, 24);
    g.rotateX(Math.PI / 2);
    g.translate(x, 0.255, 0.039);
    return g;
  };
  const brassAccents = new THREE.Mesh(
    mergeStaticGeometries([frontBadgeGeo, makeBrassCapGeo(-0.125), makeBrassCapGeo(0.125)]),
    warmBrass,
  );

  // Chrome valve bases + steam ball joint + hot-water tip merged into 1 draw
  const makeChromeBaseGeo = (x: number) => {
    const g = new THREE.CylinderGeometry(0.012, 0.014, 0.018, 24);
    g.rotateX(Math.PI / 2);
    g.translate(x, 0.255, 0.012);
    return g;
  };
  const steamJointGeo = new THREE.SphereGeometry(0.011, 20, 16);
  steamJointGeo.translate(-0.125, 0.185, -0.055);
  const waterTipGeo = new THREE.CylinderGeometry(0.0065, 0.0058, 0.016, 20);
  waterTipGeo.translate(0.125, 0.088, -0.005);
  const chromeFittings = new THREE.Mesh(
    mergeStaticGeometries([
      makeChromeBaseGeo(-0.125),
      makeChromeBaseGeo(0.125),
      steamJointGeo,
      waterTipGeo,
    ]),
    chrome,
  );

  const steamCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.125, 0.185, -0.055),
    new THREE.Vector3(-0.132, 0.125, -0.028),
    new THREE.Vector3(-0.128, 0.068, 0.012),
    new THREE.Vector3(-0.124, 0.036, 0.025),
  ]);
  const steamPipe = new THREE.Mesh(new THREE.TubeGeometry(steamCurve, 28, 0.0046, 16, false), chrome);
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
  root.add(steamTip);

  const waterCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.125, 0.185, -0.055),
    new THREE.Vector3(0.125, 0.135, -0.02),
    new THREE.Vector3(0.125, 0.095, -0.005),
  ]);
  const waterSpout = new THREE.Mesh(new THREE.TubeGeometry(waterCurve, 20, 0.0044, 16, false), chrome);
  root.add(walnutKnobs, brassAccents, chromeFittings, steamPipe, steamSleeve, waterSpout);

  // Dark recessed drip tray basin + front lip + slotted instanced grate (top at y = 0)
  const basin = new THREE.Mesh(new RoundedBoxGeometry(0.33, 0.025, 0.18, 2, 0.003), darkMetal);
  basin.position.set(0, -0.014, 0.016);
  basin.receiveShadow = true;
  root.add(basin);

  const frontLip = new THREE.Mesh(new RoundedBoxGeometry(0.335, 0.027, 0.009, 2, 0.002), grateBrushed);
  frontLip.position.set(0, -0.013, 0.108);
  root.add(frontLip);

  const barGeo = new RoundedBoxGeometry(0.31, 0.0028, 0.0065, 2, 0.0008);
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
  leftRailGeo.translate(-0.154, -0.001, 0.012);
  const rightRailGeo = new THREE.BoxGeometry(0.012, 0.003, 0.17);
  rightRailGeo.translate(0.154, -0.001, 0.012);
  const sideRails = new THREE.Mesh(mergeStaticGeometries([leftRailGeo, rightRailGeo]), grateBrushed);
  root.add(sideRails);

  // Classic E61 thermosyphon chrome mushroom bell: wide bayonet base -> pinched neck -> flared mushroom crown
  const bellPts = [
    new THREE.Vector2(0.036, 0.138),
    new THREE.Vector2(0.0435, 0.138),
    new THREE.Vector2(0.045, 0.142),
    new THREE.Vector2(0.045, 0.153),
    new THREE.Vector2(0.0415, 0.157),
    new THREE.Vector2(0.0325, 0.163), // pinched E61 waist
    new THREE.Vector2(0.0315, 0.174),
    new THREE.Vector2(0.0325, 0.184),
    new THREE.Vector2(0.0405, 0.192), // flared mushroom crown underside
    new THREE.Vector2(0.0425, 0.198),
    new THREE.Vector2(0.042, 0.207),
    new THREE.Vector2(0.0375, 0.215),
    new THREE.Vector2(0.0285, 0.222),
    new THREE.Vector2(0.017, 0.226),
    new THREE.Vector2(0.0, 0.226),
  ];
  const bell = new THREE.Mesh(new THREE.LatheGeometry(bellPts, 64), chrome);
  bell.castShadow = true;
  bell.receiveShadow = true;
  root.add(bell);

  // Group head mounting flange back to machine splashback
  const neck = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.062, 0.075), chrome);
  neck.position.set(0, 0.178, -0.045);
  root.add(neck);

  // Dark rubber group gasket ring at y = 0.137
  const gasket = new THREE.Mesh(new THREE.TorusGeometry(0.0355, 0.0022, 12, 48), darkMetal);
  gasket.rotation.x = Math.PI / 2;
  gasket.position.y = 0.137;
  root.add(gasket);

  // Animated walnut top flow-control paddle perched on the E61 mushroom crown
  const flowPaddlePivot = new THREE.Group();
  flowPaddlePivot.position.set(0, 0.226, 0);

  const paddleStem = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.011, 0.014, 24), chrome);
  paddleStem.position.y = 0.007;
  flowPaddlePivot.add(paddleStem);

  const paddleCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.006, 24), warmBrass);
  paddleCollar.position.y = 0.016;
  flowPaddlePivot.add(paddleCollar);

  // Turned walnut teardrop paddle extending forward along +Z
  const paddleArm = new THREE.Mesh(new RoundedBoxGeometry(0.013, 0.009, 0.044, 3, 0.0035), walnut);
  paddleArm.position.set(0, 0.021, 0.018);
  flowPaddlePivot.add(paddleArm);

  const paddleCap = new THREE.Mesh(new THREE.CylinderGeometry(0.0085, 0.0085, 0.0095, 24), walnut);
  paddleCap.position.set(0, 0.021, 0);
  flowPaddlePivot.add(paddleCap);
  root.add(flowPaddlePivot);

  // Classic E61 brew lever on the right side of the group head (pivots upward when pulling)
  const leverCam = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.022, 20), chrome);
  leverCam.rotation.z = Math.PI / 2;
  leverCam.position.set(0.044, 0.172, -0.008);
  root.add(leverCam);

  const leverPivot = new THREE.Group();
  leverPivot.position.set(0.052, 0.172, -0.008);
  const leverRod = new THREE.Mesh(new THREE.CylinderGeometry(0.0038, 0.0038, 0.055, 12), chrome);
  leverRod.rotation.x = Math.PI / 2;
  leverRod.position.set(0, 0, 0.026);
  const leverGrip = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.009, 0.032, 20), walnut);
  leverGrip.rotation.x = Math.PI / 2;
  leverGrip.position.set(0, 0, 0.064);
  leverPivot.add(leverRod, leverGrip);
  root.add(leverPivot);

  // Dual live-needle analog gauges embedded in upper splashback
  const brewGauge = createAnalogGauge({
    title: 'BREW BAR',
    maxVal: 16,
    greenRange: [8, 10],
    radius: 0.024,
    bezelMaterial: chrome,
    capMaterial: warmBrass,
  });
  brewGauge.group.position.set(-0.072, 0.258, 0.012);
  root.add(brewGauge.group);

  const steamGauge = createAnalogGauge({
    title: 'STEAM',
    maxVal: 2.5,
    greenRange: [1.0, 1.5],
    radius: 0.024,
    bezelMaterial: chrome,
    capMaterial: warmBrass,
  });
  steamGauge.group.position.set(0.072, 0.258, 0.012);
  root.add(steamGauge.group);

  // Smooth damped state for paddle, lever, and live gauge needles
  let controlVisual = 0;
  let brewNeedleBar = 0;
  let brewNeedleVel = 0;
  let steamNeedleBar = 1.32;
  let lastGaugeElapsed = -1;

  const applyControl = (v: number) => {
    // Flow paddle sweeps from -0.58 rad (left closed) to +0.52 rad (right full flow)
    flowPaddlePivot.rotation.y = -0.58 + v * 1.1;
    // Side E61 cam lever lifts smoothly from down (+0.48 rad) to horizontal (-0.18 rad)
    leverPivot.rotation.x = 0.48 - v * 0.66;
  };
  applyControl(0);
  brewGauge.setNeedle(0);
  steamGauge.setNeedle(1.32 / 2.5);

  return {
    id: 'e61-bianca',
    root,
    setControl(active01: number) {
      const target = Math.max(0, Math.min(1, active01));
      controlVisual += (target - controlVisual) * 0.22;
      if (Math.abs(target - controlVisual) < 0.002) controlVisual = target;
      applyControl(controlVisual);
    },
    setGauge(brewBar: number, steamBar: number, pulseAmp: number, elapsed: number) {
      const dt = lastGaugeElapsed < 0 ? 0.016 : Math.max(0.001, Math.min(0.05, elapsed - lastGaugeElapsed));
      lastGaugeElapsed = elapsed;

      // Damped vibratory pump ripple envelope (organic ~7.5 Hz visual needle tremor, never raw 60 Hz)
      const ripple =
        pulseAmp > 0.001
          ? Math.sin(elapsed * 47.0) * pulseAmp * 0.65 + Math.sin(elapsed * 29.0) * pulseAmp * 0.35
          : 0;
      const targetBrew = Math.max(0, Math.min(16, brewBar + ripple));

      // Critically damped 2nd-order spring for natural analog Bourdon tube needle response
      const stiffness = 120;
      const damping = 18;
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
