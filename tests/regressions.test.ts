/// <reference types="vite/client" />
import { describe, it, expect } from 'vitest';
import { createDefaultPrep, createInitialShotState, stepExtraction } from '../src/sim/extraction';
import materialsSrc from '../src/scene/materials.ts?raw';
import extractionVisualsSrc from '../src/scene/ExtractionVisuals.ts?raw';
import espressoSceneSrc from '../src/scene/EspressoScene.ts?raw';
import baristaStationSrc from '../src/scene/BaristaStation.ts?raw';
import prepVisualsSrc from '../src/scene/PrepVisuals.ts?raw';
import lineaMiniSrc from '../src/scene/machines/lineaMini.ts?raw';
import e61BiancaSrc from '../src/scene/machines/e61Bianca.ts?raw';
import mainSrc from '../src/main.ts?raw';

describe('regression guards', () => {
  it('never calls reversed smoothstep(hi, lo, x) with literal hi > lo in scene shaders', () => {
    const files: Array<[string, string]> = [
      ['src/scene/materials.ts', materialsSrc],
      ['src/scene/ExtractionVisuals.ts', extractionVisualsSrc],
      ['src/scene/EspressoScene.ts', espressoSceneSrc],
    ];
    // Matches smoothstep(<num>, <num>, ...) where first literal > second literal
    const re = /\bsmoothstep\(\s*([+-]?\d*\.?\d+)\s*,\s*([+-]?\d*\.?\d+)\s*,/g;
    for (const [file, src] of files) {
      for (const m of src.matchAll(re)) {
        const edge0 = Number(m[1]);
        const edge1 = Number(m[2]);
        expect(edge0, `${file} has reversed smoothstep(${edge0}, ${edge1}, ...)`).toBeLessThanOrEqual(
          edge1,
        );
      }
    }
  });

  it('keeps ExtractionVisuals free of circular imports from EspressoScene', () => {
    expect(extractionVisualsSrc).not.toMatch(/from\s+['"]\.\/EspressoScene['"]/);
  });

  it('keeps espressoBodyMesh open-ended so no top cap occludes the crema disc', () => {
    expect(extractionVisualsSrc).toMatch(/CylinderGeometry\([^)]*,\s*true\s*\)/);
    expect(extractionVisualsSrc).toContain('espressoBodyMesh');
  });

  it('never shrinks dynamic InstancedMesh pools to count = 0 (WebGPU r174 buffer quirk)', () => {
    const files: Array<[string, string]> = [
      ['src/scene/BaristaStation.ts', baristaStationSrc],
      ['src/scene/PrepVisuals.ts', prepVisualsSrc],
      ['src/scene/ExtractionVisuals.ts', extractionVisualsSrc],
    ];
    for (const [file, src] of files) {
      expect(src, `${file} assigns .count = 0 on an InstancedMesh`).not.toMatch(/\.count\s*=\s*0\b/);
    }
  });

  it('resets scene.environmentRotation to 0 after baking the studio PMREM', () => {
    expect(espressoSceneSrc).toMatch(/environmentRotation\.set\(\s*0\s*,\s*0\s*,\s*0\s*\)/);
  });

  it('aligns steam wand burn-guard sleeves coaxially via curve tangent instead of hardcoded +0.42 X tilt', () => {
    const rigs: Array<[string, string]> = [
      ['src/scene/machines/lineaMini.ts', lineaMiniSrc],
      ['src/scene/machines/e61Bianca.ts', e61BiancaSrc],
    ];
    for (const [file, src] of rigs) {
      expect(src, `${file} must align steamSleeve via setFromUnitVectors`).toContain(
        'steamSleeve.quaternion.setFromUnitVectors',
      );
      expect(src, `${file} must not use legacy misaligned rotation.x = 0.42`).not.toContain(
        'steamSleeve.rotation.x = 0.42',
      );
    }
  });

  it('keeps bean canister opaque (no smoked glass wall)', () => {
    expect(baristaStationSrc).not.toContain('createSmokedGlassMaterial');
  });

  it('clears HUD telemetry cache and forces redraw when entering pull or starting a new round', () => {
    const pullBlock = mainSrc.slice(mainSrc.indexOf("case 'pull':"), mainSrc.indexOf("case 'result':"));
    expect(pullBlock).toContain('updateTelemetryUI()');
    expect(pullBlock).toContain('espressoScene.updateScaleDisplay(0, 0, true)');

    const resetBlock = mainSrc.slice(
      mainSrc.indexOf('function startNewRound()'),
      mainSrc.indexOf('function triggerScoopToCup()'),
    );
    expect(resetBlock).toContain('updateTelemetryUI()');
    expect(resetBlock).toContain('espressoScene.updateScaleDisplay(0, 0, true)');
  });

  it('initializes fresh shot state at zero elapsed time, yield, and flow', () => {
    const prep = createDefaultPrep();
    const shot = createInitialShotState(prep);
    expect(shot.elapsedSec).toBe(0);
    expect(shot.yieldGrams).toBe(0);
    expect(shot.flowRateGps).toBe(0);
    expect(shot.streamStage).toBe('idle');
    // Residual drip-off after release always settles below the 0.04 g/s grading threshold
    for (let i = 0; i < 400; i++) stepExtraction(shot, prep, true, 0.05);
    for (let i = 0; i < 80; i++) stepExtraction(shot, prep, false, 0.05);
    expect(shot.flowRateGps).toBeLessThan(0.04);
  });

  it('renders HQ directly via AgX tone mapping without fragile bloom/PostProcessing or runtime shadow.map disposal', () => {
    expect(espressoSceneSrc).not.toContain('PostProcessing');
    expect(espressoSceneSrc).not.toContain('BloomNode');
    expect(espressoSceneSrc).not.toContain('shadow.map = null');
  });

  it('routes scoop transfers through srcAbove with upward handle tilt (negative rotZ) so neither bowl nor handle clips', () => {
    expect(baristaStationSrc).not.toContain('lerpVectors(this.scoopRestPos, srcDip');
    expect(baristaStationSrc).toContain('lerpVectors(this.scoopRestPos, srcAbove');
    expect(baristaStationSrc).toContain('lerpVectors(srcAbove, srcDip');
    expect(baristaStationSrc).toContain('lerpVectors(srcDip, srcAbove');
    // Handle extends along -X; positive rotZ pitches handle downward into canister/cup walls
    expect(baristaStationSrc).not.toMatch(/rotZ\s*=\s*[^;\n]*0\.34/);
    expect(baristaStationSrc).not.toMatch(/rotZ\s*=\s*[^;\n]*0\.9\s*\*\s*tilt/);
  });

  it('frames pull camera low enough that the 3D scale display clears the bottom telemetry HUD', () => {
    const pullBlock = espressoSceneSrc.slice(
      espressoSceneSrc.indexOf('pull: {'),
      espressoSceneSrc.indexOf('result: {'),
    );
    const m = pullBlock.match(/target:\s*new THREE\.Vector3\(\s*[+-]?[0-9.]+\s*,\s*([+-]?[0-9.]+)/);
    expect(m).not.toBeNull();
    expect(Number(m![1])).toBeLessThanOrEqual(0.05);
  });
});
