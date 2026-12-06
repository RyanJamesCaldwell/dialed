export interface PrepState {
  /** Grams of coffee in basket (16.0 - 20.0, target 18.0) */
  doseGrams: number;
  /** Grind dial (1.0 = ultra fine, 3.5 = sweet spot, 9.0 = coarse) */
  grindSetting: number;
  /** Hidden WDT distribution evenness (0 = clumpy/uneven, 1 = perfectly level) */
  distribution: number;
  /** Tamp pressure normalized (0 = untamped, 0.75 = ideal ~15kg, 1 = max) */
  tampPressure: number;
  /** Tamp tilt severity (0 = perfectly level, 1 = severe tilt) */
  tampTilt: number;
  /** Direction of tilt/weakness in radians (0 = 3 o'clock, PI/2 = 12 o'clock, PI = 9 o'clock) */
  tiltAngleRad: number;
}

export interface TelemetrySample {
  time: number;
  weight: number;
  flowRate: number;
  pressureBar: number;
  channeling: number;
}

export type StreamStage = 'idle' | 'beads' | 'cone' | 'stream';

export interface ShotState {
  elapsedSec: number;
  yieldGrams: number;
  flowRateGps: number;
  pressureBar: number;
  /** 0..1 pre-infusion saturation of puck */
  saturation: number;
  /** 0..1 instantaneous channeling intensity */
  channeling: number;
  /** Peak channeling observed during shot */
  peakChanneling: number;
  /** Clock hour (1-12) where channeling occurs */
  channelClockHour: number;
  /** Angle in radians on the basket underside where channeling jets originate */
  channelAngleRad: number;
  /** 0..1 color progression: 0=near-black, 0.45=mahogany+tiger, 1=pale blond */
  colorProgress: number;
  /** 0..1 tiger stripe intensity */
  tigerStriping: number;
  /** 0..1 crema thickness & richness */
  cremaThickness: number;
  cremaRichness: number;
  /** Current stream visual phase */
  streamStage: StreamStage;
  /** True once pump has been engaged */
  started: boolean;
  /** True while pump is currently active */
  pumping: boolean;
  /** Telemetry history for grading & result curve */
  samples: TelemetrySample[];
  privateSampleAccum: number;
}

export function createDefaultPrep(): PrepState {
  return {
    doseGrams: 18.0,
    grindSetting: 3.5,
    distribution: 0.92,
    tampPressure: 0.78,
    tampTilt: 0.04,
    tiltAngleRad: Math.PI, // 9 o'clock if it were to channel
  };
}

export function angleToClockHour(angleRad: number): number {
  // 0 rad = 3 o'clock, PI/2 = 12 o'clock, PI = 9 o'clock, -PI/2 = 6 o'clock
  const deg = ((90 - (angleRad * 180) / Math.PI) % 360 + 360) % 360;
  const hour = Math.round(deg / 30) % 12;
  return hour === 0 ? 12 : hour;
}

export function createInitialShotState(prep: PrepState): ShotState {
  return {
    elapsedSec: 0,
    yieldGrams: 0,
    flowRateGps: 0,
    pressureBar: 0,
    saturation: 0,
    channeling: 0,
    peakChanneling: 0,
    channelClockHour: angleToClockHour(prep.tiltAngleRad),
    channelAngleRad: prep.tiltAngleRad,
    colorProgress: 0,
    tigerStriping: 0,
    cremaThickness: 0,
    cremaRichness: 0.85,
    streamStage: 'idle',
    started: false,
    pumping: false,
    samples: [],
    privateSampleAccum: 0,
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * Computes baseline hydraulic resistance and channeling propensity from prep parameters.
 * Tuned so 18g, grind=3.5, distribution=0.9+, tampPressure=0.75, tampTilt<0.08
 * produces ~36g in ~27.5s (~1.55 g/s steady state after ~4.5s pre-infusion).
 */
export function computePuckPhysics(prep: PrepState) {
  const doseFactor = Math.pow(clamp(prep.doseGrams, 14, 22) / 18.0, 1.85);

  // Exponential resistance curve around grind 3.5 (finer = dramatically higher resistance)
  const grindDelta = 3.5 - clamp(prep.grindSetting, 1.0, 9.0);
  const grindFactor = Math.exp(grindDelta * 0.56);

  // Proper tamping compacts the puck; under-tamping lowers resistance and risks channeling
  const tampCompaction = 0.52 + 0.55 * clamp(prep.tampPressure, 0, 1);

  // Channeling propensity from uneven WDT distribution, tilted tamp, or very weak tamp
  const distDeficit = clamp(1 - prep.distribution, 0, 1);
  const tiltDeficit = clamp(prep.tampTilt, 0, 1);
  const weakTampDeficit = clamp((0.45 - prep.tampPressure) / 0.45, 0, 1);

  const rawChannelRisk = clamp(
    distDeficit * 0.72 + tiltDeficit * 0.85 + weakTampDeficit * 0.35,
    0,
    1,
  );

  // Base resistance (nominal ~1.0 at sweet spot)
  const baseResistance = doseFactor * grindFactor * tampCompaction;

  return {
    baseResistance,
    rawChannelRisk,
  };
}

/**
 * Advances the espresso extraction simulation by `dt` seconds.
 */
export function stepExtraction(
  shot: ShotState,
  prep: PrepState,
  pumpOn: boolean,
  dt: number,
): ShotState {
  const safeDt = clamp(dt, 0, 0.1);
  if (safeDt <= 0) return shot;

  shot.pumping = pumpOn;
  if (pumpOn) {
    shot.started = true;
  }

  if (!shot.started) {
    return shot;
  }

  const { baseResistance, rawChannelRisk } = computePuckPhysics(prep);

  if (pumpOn) {
    shot.elapsedSec += safeDt;

    // 1. Pressure build-up (vibratory pump ramps over ~2.8s toward resistance-limited ceiling)
    const targetPressure = clamp(
      9.0 * (baseResistance / (0.28 + baseResistance * 0.72)),
      2.2,
      10.6,
    );
    const rampRate = 1.45;
    shot.pressureBar += (targetPressure - shot.pressureBar) * (1 - Math.exp(-safeDt * rampRate));

    // 2. Puck saturation (pre-infusion time: ~3.5s at sweet spot, longer if fine, shorter if coarse)
    const satRate = clamp(0.28 / Math.pow(baseResistance, 0.42), 0.09, 0.85);
    shot.saturation = clamp(shot.saturation + satRate * safeDt, 0, 1);

    // 3. Puck erosion over extraction (solubles dissolve, resistance gently drops over time)
    const yieldRatio = shot.yieldGrams / Math.max(prep.doseGrams, 1);
    const erosion = 1 - clamp(yieldRatio * 0.11, 0, 0.34);

    // 4. Channeling eruption once pressure & saturation are up
    const channelActivation = clamp((shot.saturation - 0.55) / 0.35, 0, 1);
    const pressureDrive = clamp((shot.pressureBar - 3.5) / 5.5, 0, 1);
    const excessRisk = clamp((rawChannelRisk - 0.18) / 0.82, 0, 1);
    const targetChanneling = excessRisk * channelActivation * (0.6 + 0.4 * pressureDrive);
    shot.channeling += (targetChanneling - shot.channeling) * (1 - Math.exp(-safeDt * 2.6));
    shot.peakChanneling = Math.max(shot.peakChanneling, shot.channeling);

    // Channeling punches a low-resistance bypass through the puck -> faster, thinner flow
    const effectiveResistance = Math.max(
      0.16,
      baseResistance * erosion * (1 - shot.channeling * 0.58),
    );

    // 5. Flow rate (g/s): beads start around saturation 0.62, full cone by 0.92
    if (shot.saturation < 0.58) {
      shot.flowRateGps = 0;
      shot.streamStage = shot.saturation > 0.38 ? 'beads' : 'idle';
    } else {
      const flowRamp = clamp((shot.saturation - 0.58) / 0.36, 0, 1);
      // Tuned constant 1.22 gives ~36.0g at 27.5s for sweet-spot 18g / grind 3.5 prep
      const nominalFlow = (1.22 * (shot.pressureBar / 9.0)) / effectiveResistance;
      const targetFlow = clamp(nominalFlow * (0.12 + 0.88 * flowRamp), 0.04, 7.5);
      shot.flowRateGps += (targetFlow - shot.flowRateGps) * (1 - Math.exp(-safeDt * 4.5));

      if (shot.saturation < 0.76) {
        shot.streamStage = 'beads';
      } else if (shot.saturation < 0.92) {
        shot.streamStage = 'cone';
      } else {
        shot.streamStage = 'stream';
      }
    }

    shot.yieldGrams += shot.flowRateGps * safeDt;

    // 6. Color progression (near-black -> dark mahogany w/ tiger stripes -> blond)
    const ratio = shot.yieldGrams / Math.max(prep.doseGrams, 1);
    const channelPaleBoost = shot.channeling * 0.34;
    shot.colorProgress = clamp(ratio / 2.65 + channelPaleBoost, 0, 1);

    // Tiger striping peaks during balanced 1:0.4 to 1:1.8 extraction when pressure is ~8-9.5 bar & low channeling
    const ratioBand = Math.exp(-Math.pow((ratio - 1.1) / 0.65, 2));
    const pressureSweet = 1 - clamp(Math.abs(shot.pressureBar - 8.8) / 4.5, 0, 1);
    shot.tigerStriping = clamp(
      ratioBand * pressureSweet * (1 - shot.channeling * 0.85),
      0,
      1,
    );

    // 7. Crema richness & thickness
    const idealFlow = 1 - clamp(Math.abs(shot.flowRateGps - 1.55) / 2.2, 0, 1);
    const cremaGain = (0.35 + 0.65 * idealFlow) * (1 - shot.channeling * 0.55);
    shot.cremaThickness = clamp(shot.yieldGrams / 28, 0, 1) * clamp(0.45 + 0.55 * cremaGain, 0.2, 1);
    shot.cremaRichness = clamp(
      0.92 - shot.colorProgress * 0.45 - shot.channeling * 0.35 + shot.tigerStriping * 0.18,
      0.15,
      1,
    );

    // Record telemetry every 0.25s
    shot.privateSampleAccum += safeDt;
    if (shot.privateSampleAccum >= 0.25) {
      shot.privateSampleAccum -= 0.25;
      shot.samples.push({
        time: Number(shot.elapsedSec.toFixed(2)),
        weight: Number(shot.yieldGrams.toFixed(2)),
        flowRate: Number(shot.flowRateGps.toFixed(2)),
        pressureBar: Number(shot.pressureBar.toFixed(2)),
        channeling: Number(shot.channeling.toFixed(2)),
      });
    }
  } else {
    // Pump off: pressure bleeds via 3-way solenoid, residual drips taper off over ~0.9s
    shot.pressureBar *= Math.exp(-safeDt * 7.5);
    shot.channeling *= Math.exp(-safeDt * 6.0);
    shot.flowRateGps *= Math.exp(-safeDt * 4.2);
    if (shot.flowRateGps > 0.04) {
      shot.yieldGrams += shot.flowRateGps * safeDt;
      shot.streamStage = shot.flowRateGps > 0.22 ? 'cone' : 'beads';
    } else {
      shot.flowRateGps = 0;
      shot.streamStage = 'idle';
    }
  }

  return shot;
}
