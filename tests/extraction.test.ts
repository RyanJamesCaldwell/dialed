import { describe, it, expect } from 'vitest';
import {
  angleToClockHour,
  createDefaultPrep,
  createInitialShotState,
  stepExtraction,
  type PrepState,
} from '../src/sim/extraction';
import { getMachineProfile, MACHINE_ORDER, MACHINES } from '../src/sim/machines';
import { gradeShot } from '../src/sim/grading';

function simulatePull(prep: PrepState, durationSec: number, dt = 0.05) {
  const shot = createInitialShotState(prep);
  const steps = Math.round(durationSec / dt);
  for (let i = 0; i < steps; i++) {
    stepExtraction(shot, prep, true, dt);
  }
  return shot;
}

describe('extraction simulation', () => {
  it('pulls a dialed-in 18g shot to ~36g in 25-30s with high score', () => {
    const prep = createDefaultPrep();
    const shot = simulatePull(prep, 27.5);

    expect(shot.yieldGrams).toBeGreaterThan(32);
    expect(shot.yieldGrams).toBeLessThan(40);
    expect(shot.peakChanneling).toBeLessThan(0.2);
    expect(shot.streamStage).toBe('stream');

    const grade = gradeShot(shot, prep);
    expect(grade.score).toBeGreaterThanOrEqual(88);
    expect(grade.channeled).toBe(false);
  });

  it('runs much faster and grades as sour when grind is too coarse', () => {
    const prep: PrepState = {
      ...createDefaultPrep(),
      grindSetting: 6.5,
    };
    const shot = simulatePull(prep, 15);
    expect(shot.yieldGrams).toBeGreaterThan(42);

    const grade = gradeShot(shot, prep);
    expect(grade.score).toBeLessThan(65);
    expect(grade.verdict.toLowerCase()).toContain('sour');
    expect(grade.verdict.toLowerCase()).toContain('fast');
  });

  it('chokes with high pressure and low yield when grind is too fine', () => {
    const prep: PrepState = {
      ...createDefaultPrep(),
      grindSetting: 1.2,
    };
    const shot = simulatePull(prep, 30);
    expect(shot.pressureBar).toBeGreaterThan(9.5);
    expect(shot.yieldGrams).toBeLessThan(18);

    const grade = gradeShot(shot, prep);
    expect(grade.score).toBeLessThan(65);
  });

  it('channels at the tilted clock position, increases flow, and pales the stream', () => {
    const cleanPrep = createDefaultPrep();
    const badPrep: PrepState = {
      ...cleanPrep,
      distribution: 0.25,
      tampTilt: 0.78,
      tiltAngleRad: Math.PI, // 9 o'clock
    };

    const cleanShot = simulatePull(cleanPrep, 22);
    const badShot = simulatePull(badPrep, 22);

    expect(badShot.peakChanneling).toBeGreaterThan(0.4);
    expect(badShot.yieldGrams).toBeGreaterThan(cleanShot.yieldGrams * 1.25);
    expect(badShot.colorProgress).toBeGreaterThan(cleanShot.colorProgress + 0.15);
    expect(badShot.channelClockHour).toBe(9);

    const grade = gradeShot(badShot, badPrep);
    expect(grade.channeled).toBe(true);
    expect(grade.channelClockText).toBe("9 o'clock");
    expect(grade.verdict).toContain("9 o'clock");
    expect(grade.score).toBeLessThan(70);
  });

  it('maps angles to clock hours accurately', () => {
    expect(angleToClockHour(Math.PI / 2)).toBe(12);
    expect(angleToClockHour(0)).toBe(3);
    expect(angleToClockHour(-Math.PI / 2)).toBe(6);
    expect(angleToClockHour(Math.PI)).toBe(9);
  });

  it('handles zero-yield aborted pull safely', () => {
    const prep = createDefaultPrep();
    const shot = simulatePull(prep, 2);
    const grade = gradeShot(shot, prep);
    expect(grade.score).toBeLessThanOrEqual(15);
    expect(grade.tier).toBe('SINK SHOT');
  });

  it('distinguishes e61-bianca passive ramp from linea-mini crisp rotary ramp', () => {
    expect(MACHINE_ORDER).toEqual(['e61-bianca', 'linea-mini']);
    expect(getMachineProfile().id).toBe('e61-bianca');
    expect(MACHINES['linea-mini'].pumpKind).toBe('rotary');

    const e61Prep: PrepState = { ...createDefaultPrep(), machineId: 'e61-bianca' };
    const lineaPrep: PrepState = { ...createDefaultPrep(), machineId: 'linea-mini' };

    // At 2.0s, Linea Mini has nearly hit full 9 bar while E61 is still ramping through pre-infusion
    const e61Early = simulatePull(e61Prep, 2.0);
    const lineaEarly = simulatePull(lineaPrep, 2.0);
    expect(lineaEarly.pressureBar).toBeGreaterThan(e61Early.pressureBar + 2.0);
    expect(lineaEarly.pressureBar).toBeGreaterThan(7.5);
    expect(e61Early.pressureBar).toBeLessThan(6.5);

    // At steady state (10s), both sit near 9 bar, with vibe pulse > rotary pulse
    const e61Steady = simulatePull(e61Prep, 10.0);
    const lineaSteady = simulatePull(lineaPrep, 10.0);
    expect(e61Steady.pressureBar).toBeGreaterThan(8.3);
    expect(lineaSteady.pressureBar).toBeGreaterThan(8.5);
    expect(e61Steady.pumpPulseAmp).toBeGreaterThan(0.1);
    expect(lineaSteady.pumpPulseAmp).toBeLessThan(0.04);
  });

  it('decays pressure briskly and drips off smoothly to <0.08 g/s within 1.2-2.5s after pump stop', () => {
    const prep = createDefaultPrep();
    const shot = simulatePull(prep, 25.0);
    const releaseYield = shot.yieldGrams;
    const releaseFlow = shot.flowRateGps;
    expect(releaseFlow).toBeGreaterThan(1.0);

    const dt = 0.05;
    let timeToBelowThreshold: number | null = null;
    for (let i = 1; i <= 60; i++) {
      stepExtraction(shot, prep, false, dt);
      const t = i * dt;
      if (i === 10) {
        // After 0.5s, 3-way solenoid has relieved almost all head pressure
        expect(shot.pressureBar).toBeLessThan(0.25);
      }
      if (timeToBelowThreshold === null && shot.flowRateGps < 0.08) {
        timeToBelowThreshold = t;
      }
    }

    expect(timeToBelowThreshold).not.toBeNull();
    expect(timeToBelowThreshold!).toBeGreaterThanOrEqual(1.1);
    expect(timeToBelowThreshold!).toBeLessThanOrEqual(2.5);
    expect(shot.yieldGrams).toBeGreaterThan(releaseYield + 0.3);
    expect(shot.flowRateGps).toBe(0);
    expect(shot.streamStage).toBe('idle');
    expect(shot.pumpPulseAmp).toBe(0);
  });

  it('supports optional flowControl scaling in machine hydraulics', () => {
    const fullFlow = simulatePull({ ...createDefaultPrep(), machineId: 'e61-bianca', flowControl: 1.0 }, 10);
    const throttled = simulatePull({ ...createDefaultPrep(), machineId: 'e61-bianca', flowControl: 0.5 }, 10);
    expect(throttled.pressureBar).toBeLessThan(fullFlow.pressureBar * 0.6);
  });
});
