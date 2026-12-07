import type { PrepState, ShotState } from './extraction';

export type ShotTier = 'GOD SHOT' | 'BARISTA' | 'DRINKABLE' | 'SINK SHOT';

export interface ShotGrade {
  score: number;
  tier: ShotTier;
  verdict: string;
  ratio: number;
  ratioText: string;
  timeSec: number;
  yieldGrams: number;
  doseGrams: number;
  channeled: boolean;
  channelClockText: string | null;
  breakdown: {
    ratio: number; // 0..100
    time: number; // 0..100
    evenness: number; // 0..100
    extraction: number; // 0..100
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export function gradeShot(shot: ShotState, prep: PrepState): ShotGrade {
  const dose = Math.max(prep.doseGrams, 1);
  const yieldG = Math.max(shot.yieldGrams, 0);
  const timeSec = Math.max(shot.elapsedSec, 0);
  const ratio = yieldG / dose;
  const ratioText = `1:${ratio.toFixed(1)}`;

  const targetRatio = prep.targetRatio ?? 2.0;
  const targetTimeMin = prep.targetTimeMin ?? 25;
  const targetTimeMax = prep.targetTimeMax ?? 30;

  // 1. Ratio score: target bag ratio (default 2.0 -> 18g to 36g)
  const ratioErr = Math.abs(ratio - targetRatio);
  const ratioScore =
    yieldG < 4
      ? 0
      : clamp(Math.round(100 * Math.exp(-Math.pow(ratioErr / 0.65, 1.8))), 0, 100);

  // 2. Time score: target bag time window (default 25-30s)
  let timeErr = 0;
  if (timeSec < targetTimeMin) timeErr = targetTimeMin - timeSec;
  else if (timeSec > targetTimeMax) timeErr = timeSec - targetTimeMax;
  const timeScore =
    timeSec < 4
      ? 0
      : clamp(Math.round(100 * Math.exp(-Math.pow(timeErr / 9.5, 1.7))), 0, 100);

  // 3. Evenness / channeling score
  const channeled = shot.peakChanneling >= 0.24;
  const channelClockText = channeled ? `${shot.channelClockHour} o'clock` : null;
  const evennessScore = clamp(
    Math.round(
      100 -
        shot.peakChanneling * 72 -
        (1 - prep.distribution) * 18 -
        prep.tampTilt * 22,
    ),
    0,
    100,
  );

  // 4. Extraction balance (dose near 18g, crema richness, not severely blonded)
  const doseErr = Math.abs(prep.doseGrams - 18.0);
  const dosePenalty = doseErr * 6;
  const blondPenalty = clamp((shot.colorProgress - 0.78) * 90, 0, 30);
  const extractionScore = clamp(
    Math.round(shot.cremaRichness * 100 - dosePenalty - blondPenalty + 12),
    0,
    100,
  );

  // Weighted composite
  let total = Math.round(
    ratioScore * 0.42 +
      timeScore * 0.24 +
      evennessScore * 0.22 +
      extractionScore * 0.12,
  );

  if (yieldG < 6 || timeSec < 5) {
    total = Math.min(total, 15);
  } else if (ratio < 1.15) {
    total = Math.min(total, 58);
  }

  let tier: ShotTier = 'SINK SHOT';
  if (total >= 90) tier = 'GOD SHOT';
  else if (total >= 75) tier = 'BARISTA';
  else if (total >= 55) tier = 'DRINKABLE';

  const verdict = buildVerdict({
    total,
    ratio,
    targetRatio,
    timeSec,
    targetTimeMin,
    targetTimeMax,
    yieldG,
    channeled,
    channelClockText,
    dose: prep.doseGrams,
    tiger: shot.tigerStriping,
    blond: shot.colorProgress > 0.82,
  });

  return {
    score: total,
    tier,
    verdict,
    ratio,
    ratioText,
    timeSec: Number(timeSec.toFixed(1)),
    yieldGrams: Number(yieldG.toFixed(1)),
    doseGrams: Number(prep.doseGrams.toFixed(1)),
    channeled,
    channelClockText,
    breakdown: {
      ratio: ratioScore,
      time: timeScore,
      evenness: evennessScore,
      extraction: extractionScore,
    },
  };
}

function buildVerdict(ctx: {
  total: number;
  ratio: number;
  targetRatio: number;
  timeSec: number;
  targetTimeMin: number;
  targetTimeMax: number;
  yieldG: number;
  channeled: boolean;
  channelClockText: string | null;
  dose: number;
  tiger: number;
  blond: boolean;
}): string {
  if (ctx.yieldG < 6) {
    return 'Choked — grind too fine, try coarser.';
  }

  if (ctx.total >= 90) {
    return ctx.tiger > 0.3
      ? 'Syrupy, sweet, clean tiger striping.'
      : 'Balanced, glossy crema, dead-on ratio.';
  }

  const parts: string[] = [];
  const fastThreshold = ctx.targetTimeMin - 3;
  const slowThreshold = ctx.targetTimeMax + 4;
  const shortRatio = ctx.targetRatio - 0.35;
  const longRatio = ctx.targetRatio + 0.4;

  // Flavor / extraction note
  if (ctx.timeSec < ctx.targetTimeMin - 4 || ctx.ratio < ctx.targetRatio - 0.45) {
    parts.push('Sour');
  } else if (ctx.timeSec > slowThreshold || ctx.ratio > ctx.targetRatio + 0.55 || ctx.blond) {
    parts.push('Bitter');
  } else if (ctx.total >= 78) {
    parts.push('Sweet');
  } else {
    parts.push('Astringent');
  }

  // Flow / timing diagnosis with actionable grind cue
  if (ctx.timeSec < fastThreshold) {
    parts.push('ran fast (try finer)');
  } else if (ctx.timeSec > slowThreshold) {
    parts.push('choked slow (try coarser)');
  } else if (ctx.ratio < shortRatio) {
    parts.push('pulled short');
  } else if (ctx.ratio > longRatio) {
    parts.push('blonded out');
  } else if (ctx.dose < 17.0) {
    parts.push('under-dosed');
  } else if (ctx.dose > 19.2) {
    parts.push('over-dosed');
  } else if (!ctx.channeled) {
    parts.push('close to sweet spot');
  }

  // Channeling callout with clock position
  if (ctx.channeled && ctx.channelClockText) {
    parts.push(`channeled at ${ctx.channelClockText}`);
  }

  const joined = parts.join(', ');
  return joined.charAt(0).toUpperCase() + joined.slice(1) + '.';
}
