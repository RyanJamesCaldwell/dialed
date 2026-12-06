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

  // 1. Ratio score: target 2.0 (18g -> 36g), generous 1.85-2.15 band
  const ratioErr = Math.abs(ratio - 2.0);
  const ratioScore =
    yieldG < 4
      ? 0
      : clamp(Math.round(100 * Math.exp(-Math.pow(ratioErr / 0.65, 1.8))), 0, 100);

  // 2. Time score: target 25-30s (center 27.5s)
  let timeErr = 0;
  if (timeSec < 25) timeErr = 25 - timeSec;
  else if (timeSec > 30) timeErr = timeSec - 30;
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
    timeSec,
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
  timeSec: number;
  yieldG: number;
  channeled: boolean;
  channelClockText: string | null;
  dose: number;
  tiger: number;
  blond: boolean;
}): string {
  if (ctx.yieldG < 6) {
    return 'Choked — grind too fine, barely a drop.';
  }

  if (ctx.total >= 90) {
    return ctx.tiger > 0.3
      ? 'Syrupy, sweet, clean tiger striping.'
      : 'Balanced, glossy crema, dead-on ratio.';
  }

  const parts: string[] = [];

  // Flavor / extraction note
  if (ctx.timeSec < 21 || ctx.ratio < 1.55) {
    parts.push('Sour');
  } else if (ctx.timeSec > 34 || ctx.ratio > 2.55 || ctx.blond) {
    parts.push('Bitter');
  } else if (ctx.total >= 78) {
    parts.push('Sweet');
  } else {
    parts.push('Astringent');
  }

  // Flow / timing diagnosis
  if (ctx.timeSec < 22) {
    parts.push('ran fast');
  } else if (ctx.timeSec > 34) {
    parts.push('choked slow');
  } else if (ctx.ratio < 1.65) {
    parts.push('pulled short');
  } else if (ctx.ratio > 2.4) {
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
