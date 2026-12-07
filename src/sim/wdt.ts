export const WDT_SECTOR_COUNT = 6;

export interface WdtState {
  /** 0..1 distribution coverage for each of the 6 angular basket sectors (0 = 3 o'clock, CCW) */
  sectors: number[];
  /** Previous normalized cursor position in pad space (-1..1) */
  lastX: number | null;
  lastY: number | null;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * Maps an angle in radians (standard math: 0 = 3 o'clock, PI/2 = 12 o'clock)
 * to a sector index in [0, WDT_SECTOR_COUNT - 1].
 */
export function angleToSectorIndex(angleRad: number): number {
  const twoPi = Math.PI * 2;
  const norm = ((angleRad % twoPi) + twoPi) % twoPi;
  const sectorWidth = twoPi / WDT_SECTOR_COUNT;
  return Math.floor((norm + sectorWidth * 0.5) / sectorWidth) % WDT_SECTOR_COUNT;
}

/**
 * Center angle (radians, 0 = 3 o'clock, PI/2 = 12 o'clock) of a given sector index.
 */
export function sectorIndexToAngle(index: number): number {
  const twoPi = Math.PI * 2;
  const idx = ((index % WDT_SECTOR_COUNT) + WDT_SECTOR_COUNT) % WDT_SECTOR_COUNT;
  return (idx / WDT_SECTOR_COUNT) * twoPi;
}

/**
 * Creates a fresh clumpy WDT basket state with 1-2 extra-clumpy weak zones.
 */
export function createWdtState(rng: () => number = Math.random): WdtState {
  const sectors = Array.from({ length: WDT_SECTOR_COUNT }, () => 0.14 + rng() * 0.12);
  // Seed one extra-clumpy mound sector so skipping zones has a clear consequence
  const clumpIdx = Math.floor(rng() * WDT_SECTOR_COUNT) % WDT_SECTOR_COUNT;
  sectors[clumpIdx] = 0.04;
  return {
    sectors,
    lastX: null,
    lastY: null,
  };
}

/**
 * Applies a normalized pad pointer move (nx, ny in [-1, 1], screen Y down) to spatial sector coverage.
 * Returns the updated overall distribution score (0..1).
 */
export function applyWdtStroke(state: WdtState, nx: number, ny: number): number {
  const mag = Math.hypot(nx, ny);
  if (state.lastX === null || state.lastY === null) {
    state.lastX = nx;
    state.lastY = ny;
    return computeWdtDistribution(state);
  }

  const dx = nx - state.lastX;
  const dy = ny - state.lastY;
  const stepDist = Math.hypot(dx, dy);
  state.lastX = nx;
  state.lastY = ny;

  // Ignore micro-jitter so parking the finger doesn't clear clumps
  if (stepDist < 0.012) {
    return computeWdtDistribution(state);
  }

  // Clamp single-frame jump so fast teleports don't insta-clear an entire zone
  const effectiveStep = Math.min(stepDist, 0.24);

  if (mag < 0.22) {
    // Center rake lightly levels all sectors
    const centerGain = effectiveStep * 0.18;
    for (let i = 0; i < WDT_SECTOR_COUNT; i++) {
      state.sectors[i] = clamp(state.sectors[i] + centerGain, 0, 1);
    }
  } else {
    // Flip Y from screen space (down = +Y) to math/clock space (up = +Y = PI/2 = 12 o'clock)
    const angle = Math.atan2(-ny, nx);
    const primary = angleToSectorIndex(angle);
    const primaryGain = effectiveStep * 0.56;
    state.sectors[primary] = clamp(state.sectors[primary] + primaryGain, 0, 1);

    // Slight bleed to the nearest neighboring sector based on offset within the wedge
    const centerAngle = sectorIndexToAngle(primary);
    let rel = angle - centerAngle;
    while (rel > Math.PI) rel -= Math.PI * 2;
    while (rel < -Math.PI) rel += Math.PI * 2;
    const neighbor =
      rel >= 0
        ? (primary + 1) % WDT_SECTOR_COUNT
        : (primary + WDT_SECTOR_COUNT - 1) % WDT_SECTOR_COUNT;
    const bleed = effectiveStep * 0.12;
    state.sectors[neighbor] = clamp(state.sectors[neighbor] + bleed, 0, 1);
  }

  return computeWdtDistribution(state);
}

export function resetWdtStrokeCursor(state: WdtState): void {
  state.lastX = null;
  state.lastY = null;
}

/**
 * Overall distribution quality blends mean coverage and weakest sector so
 * leaving an un-raked zone meaningfully hurts evenness.
 */
export function computeWdtDistribution(state: WdtState): number {
  let sum = 0;
  let minVal = 1;
  for (let i = 0; i < state.sectors.length; i++) {
    const v = clamp(state.sectors[i], 0, 1);
    sum += v;
    if (v < minVal) minVal = v;
  }
  const mean = sum / Math.max(1, state.sectors.length);
  return clamp(mean * 0.35 + minVal * 0.65, 0, 0.99);
}

/**
 * Returns the weakest sector's index, coverage (0..1), and angle (radians, 0 = 3 o'clock, PI/2 = 12 o'clock).
 */
export function getWdtWeakSpot(state: WdtState): {
  sectorIndex: number;
  coverage: number;
  angleRad: number;
} {
  let minIdx = 0;
  let minVal = Infinity;
  for (let i = 0; i < state.sectors.length; i++) {
    if (state.sectors[i] < minVal) {
      minVal = state.sectors[i];
      minIdx = i;
    }
  }
  return {
    sectorIndex: minIdx,
    coverage: clamp(minVal, 0, 1),
    angleRad: sectorIndexToAngle(minIdx),
  };
}
