import type { PrepState } from './extraction';
import type { ShotGrade, ShotTier } from './grading';

export type RoastLevel = 'light' | 'medium' | 'dark';

export interface BeanBag {
  id: string;
  name: string;
  roast: RoastLevel;
  notes: string;
  /** Hidden target grind setting for this bag (1.0 - 9.0) */
  sweetSpotGrind: number;
  targetDose: number;
  targetRatio: number;
  targetTimeMin: number;
  targetTimeMax: number;
  /** Suggested dial-in budget (player can keep pulling past this) */
  dialBudget: number;
}

export interface DialInShotLog {
  shotNumber: number;
  grindSetting: number;
  timeSec: number;
  yieldGrams: number;
  ratioText: string;
  score: number;
  tier: ShotTier;
  channeled: boolean;
}

export interface BagSession {
  bag: BeanBag;
  shots: DialInShotLog[];
  dialedIn: boolean;
  bestScore: number;
  /** Persisted across shots on the same bag so players can iterate deliberately */
  lastGrindSetting: number;
}

interface BeanCatalogEntry {
  id: string;
  name: string;
  roast: RoastLevel;
  notes: string;
  grindRange: [number, number];
  targetRatio: number;
  targetTimeMin: number;
  targetTimeMax: number;
}

export const BEAN_CATALOG: readonly BeanCatalogEntry[] = [
  {
    id: 'ethiopia-guji',
    name: 'Ethiopia Guji',
    roast: 'light',
    notes: 'Jasmine · Bergamot',
    grindRange: [2.0, 3.0],
    targetRatio: 2.4,
    targetTimeMin: 28,
    targetTimeMax: 33,
  },
  {
    id: 'kenya-nyeri',
    name: 'Kenya Nyeri',
    roast: 'light',
    notes: 'Blackcurrant · Grapefruit',
    grindRange: [2.2, 3.2],
    targetRatio: 2.3,
    targetTimeMin: 27,
    targetTimeMax: 32,
  },
  {
    id: 'colombia-huila',
    name: 'Colombia Huila',
    roast: 'medium',
    notes: 'Caramel · Red Apple',
    grindRange: [3.0, 4.2],
    targetRatio: 2.0,
    targetTimeMin: 25,
    targetTimeMax: 30,
  },
  {
    id: 'guatemala-antigua',
    name: 'Guatemala Antigua',
    roast: 'medium',
    notes: 'Milk Chocolate · Hazelnut',
    grindRange: [3.2, 4.4],
    targetRatio: 2.0,
    targetTimeMin: 25,
    targetTimeMax: 30,
  },
  {
    id: 'brazil-cerrado',
    name: 'Brazil Cerrado',
    roast: 'dark',
    notes: 'Dark Cocoa · Roasted Almond',
    grindRange: [4.1, 5.2],
    targetRatio: 1.7,
    targetTimeMin: 22,
    targetTimeMax: 27,
  },
  {
    id: 'sumatra-mandheling',
    name: 'Sumatra Mandheling',
    roast: 'dark',
    notes: 'Molasses · Cedar Spice',
    grindRange: [4.3, 5.5],
    targetRatio: 1.6,
    targetTimeMin: 21,
    targetTimeMax: 26,
  },
];

function roundTenth(v: number): number {
  return Math.round(v * 10) / 10;
}

export function createBeanBag(rng: () => number = Math.random, excludeId?: string): BeanBag {
  const pool = excludeId ? BEAN_CATALOG.filter((b) => b.id !== excludeId) : BEAN_CATALOG;
  const pick = pool[Math.floor(rng() * pool.length) % pool.length];
  const [lo, hi] = pick.grindRange;
  const sweetSpotGrind = roundTenth(lo + rng() * (hi - lo));

  return {
    id: pick.id,
    name: pick.name,
    roast: pick.roast,
    notes: pick.notes,
    sweetSpotGrind,
    targetDose: 18.0,
    targetRatio: pick.targetRatio,
    targetTimeMin: pick.targetTimeMin,
    targetTimeMax: pick.targetTimeMax,
    dialBudget: 4,
  };
}

export function createBagSession(bag: BeanBag = createBeanBag()): BagSession {
  return {
    bag,
    shots: [],
    dialedIn: false,
    bestScore: 0,
    // Start neutral in the middle-ish range so the player must dial in
    lastGrindSetting: 4.2,
  };
}

export function recordShotInBag(
  session: BagSession,
  prep: PrepState,
  grade: ShotGrade,
): DialInShotLog {
  const entry: DialInShotLog = {
    shotNumber: session.shots.length + 1,
    grindSetting: roundTenth(prep.grindSetting),
    timeSec: grade.timeSec,
    yieldGrams: grade.yieldGrams,
    ratioText: grade.ratioText,
    score: grade.score,
    tier: grade.tier,
    channeled: grade.channeled,
  };
  session.shots.push(entry);
  session.lastGrindSetting = entry.grindSetting;
  if (grade.score > session.bestScore) {
    session.bestScore = grade.score;
  }
  if (grade.score >= 90) {
    session.dialedIn = true;
  }
  return entry;
}

export function applyBagToPrep(prep: PrepState, bag: BeanBag): PrepState {
  prep.sweetSpotGrind = bag.sweetSpotGrind;
  prep.targetRatio = bag.targetRatio;
  prep.targetTimeMin = bag.targetTimeMin;
  prep.targetTimeMax = bag.targetTimeMax;
  return prep;
}

export function formatRoastLabel(roast: RoastLevel): string {
  if (roast === 'light') return 'Light Roast';
  if (roast === 'dark') return 'Dark Roast';
  return 'Medium Roast';
}
