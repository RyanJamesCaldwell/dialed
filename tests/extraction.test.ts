import { describe, it, expect } from 'vitest';
import {
  angleToClockHour,
  createDefaultPrep,
  createInitialShotState,
  stepExtraction,
  type PrepState,
} from '../src/sim/extraction';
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
});
