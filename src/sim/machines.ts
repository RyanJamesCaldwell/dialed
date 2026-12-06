export type MachineId = 'e61-bianca' | 'linea-mini';
export type PumpKind = 'vibe' | 'rotary';

export interface HydraulicsInput {
  elapsedSec: number;
  pumpOn: boolean;
  saturation: number;
  puckResistance: number;
  /** Optional flow-paddle / lever scalar (default 1.0, 0 = closed, >1 = overdrive) */
  flowControl?: number;
}

export interface HydraulicsOutput {
  targetBar: number;
  /** Damped pressure ripple envelope amplitude in bar (never raw 50/60 Hz) */
  pulseAmp: number;
}

export interface MachineProfile {
  id: MachineId;
  name: string;
  subtitle: string;
  basketMm: 58;
  pumpKind: PumpKind;
  solenoid: boolean;
  preInfusionSec: number;
  targetBar: number;
  hydraulics: (state: HydraulicsInput) => HydraulicsOutput;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function smoothstep(t: number): number {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

export const MACHINES: Record<MachineId, MachineProfile> = {
  'e61-bianca': {
    id: 'e61-bianca',
    name: 'E61 Flow',
    subtitle: 'E61 Chrome · Flow Paddle',
    basketMm: 58,
    pumpKind: 'vibe',
    solenoid: true,
    preInfusionSec: 4.5,
    targetBar: 9.0,
    hydraulics({ elapsedSec, pumpOn, puckResistance, flowControl = 1.0 }) {
      if (!pumpOn) {
        return { targetBar: 0, pulseAmp: 0 };
      }

      const flowScale = clamp(flowControl, 0, 1.25);
      // Vibratory pump ceiling rises above 9 bar on choked pucks, dips on coarse pucks
      const steadyCeiling =
        clamp(9.0 * (puckResistance / (0.28 + puckResistance * 0.72)), 2.2, 10.6) *
        flowScale;

      // E61 passive pre-infusion chamber: soft ~4.5s wet-and-ramp at nominal resistance
      // (coarse low-resistance pucks offer little backpressure so the chamber fills faster)
      const effectivePreInfSec = 4.5 * clamp(puckResistance, 0.35, 1.0);
      const t = clamp(elapsedSec / effectivePreInfSec, 0, 1);
      const rampFrac = 0.25 + 0.75 * (1 - Math.pow(1 - t, 1.8));
      const targetBar = steadyCeiling * rampFrac;
      const pulseAmp = 0.14 * clamp(targetBar / 9.0, 0, 1);

      return { targetBar, pulseAmp };
    },
  },

  'linea-mini': {
    id: 'linea-mini',
    name: 'Linea Mini',
    subtitle: 'Saturated Group · Rotary 9-Bar',
    basketMm: 58,
    pumpKind: 'rotary',
    solenoid: true,
    preInfusionSec: 2.0,
    targetBar: 9.0,
    hydraulics({ elapsedSec, pumpOn, puckResistance, flowControl = 1.0 }) {
      if (!pumpOn) {
        return { targetBar: 0, pulseAmp: 0 };
      }

      const flowScale = clamp(flowControl, 0, 1.25);
      // Rotary bypass holds rock-steady ~9.0 bar across normal resistance
      const steadyCeiling =
        clamp(9.0 * (puckResistance / (0.18 + puckResistance * 0.82)), 2.8, 9.8) *
        flowScale;

      // Saturated group: crisp 2.0s soft pre-brew then flat 9.0 bar
      const t = clamp(elapsedSec / 2.0, 0, 1);
      const rampFrac =
        t < 0.3
          ? 0.34 + 0.12 * (t / 0.3)
          : 0.46 + 0.54 * smoothstep((t - 0.3) / 0.7);
      const targetBar = steadyCeiling * rampFrac;
      const pulseAmp = 0.02 * clamp(targetBar / 9.0, 0, 1);

      return { targetBar, pulseAmp };
    },
  },
};

export const MACHINE_ORDER: MachineId[] = ['e61-bianca', 'linea-mini'];

export function getMachineProfile(id?: MachineId): MachineProfile {
  if (id && id in MACHINES) {
    return MACHINES[id];
  }
  return MACHINES['e61-bianca'];
}
