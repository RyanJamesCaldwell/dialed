import type { ShotState } from '../sim/extraction';
import type { ShotGrade } from '../sim/grading';
import { formatRoastLabel, type BagSession } from '../sim/beans';

function buildFlowSparkline(shot: ShotState): string {
  const samples = shot.samples;
  if (samples.length < 2) {
    return '<svg class="sparkline" viewBox="0 0 280 54"></svg>';
  }

  const maxT = Math.max(samples[samples.length - 1].time, 1);
  const maxFlow = Math.max(3.5, ...samples.map((s) => s.flowRate));

  const pts = samples.map((s) => {
    const x = (s.time / maxT) * 268 + 6;
    const y = 48 - (s.flowRate / maxFlow) * 40;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  const areaPts = `6,48 ${pts.join(' ')} ${(268 + 6).toFixed(1)},48`;

  // Target ~1.5 g/s dashed reference line
  const targetY = (48 - (1.5 / maxFlow) * 40).toFixed(1);

  return `
    <svg class="sparkline" viewBox="0 0 280 54" aria-label="Flow rate curve">
      <defs>
        <linearGradient id="flowGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#e2a761" stop-opacity="0.45"/>
          <stop offset="100%" stop-color="#e2a761" stop-opacity="0.02"/>
        </linearGradient>
      </defs>
      <line x1="6" y1="${targetY}" x2="274" y2="${targetY}" stroke="rgba(255,232,204,0.18)" stroke-dasharray="3 3" stroke-width="1"/>
      <polygon points="${areaPts}" fill="url(#flowGrad)"/>
      <polyline points="${pts.join(' ')}" fill="none" stroke="#f0b873" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  `;
}

export function renderResultCard(
  container: HTMLElement,
  grade: ShotGrade,
  shot: ShotState,
  onPullAnother: () => void,
  onToggleInspect?: (inspecting: boolean) => void,
  bagSession?: BagSession,
  onNewBag?: () => void,
): void {
  const tierClass =
    grade.score >= 90
      ? 'tier-god'
      : grade.score >= 75
        ? 'tier-barista'
        : grade.score >= 55
          ? 'tier-ok'
          : 'tier-sink';

  const bag = bagSession?.bag;
  const targetLabel = bag
    ? `TARGET 1:${bag.targetRatio.toFixed(1)} · ${bag.targetTimeMin}–${bag.targetTimeMax}s`
    : 'TARGET 1:2 · 25–30s';

  const shotCount = bagSession?.shots.length ?? 1;
  const budget = bag?.dialBudget ?? 4;
  const dialBadge = bagSession
    ? bagSession.dialedIn
      ? `<span class="bag-status dialed">DIALED IN · ${shotCount}/${budget}</span>`
      : `<span class="bag-status">SHOT ${shotCount}/${budget}</span>`
    : '';

  const recentShots = bagSession?.shots.slice(-4) ?? [];
  const dialLogHtml =
    recentShots.length > 0
      ? `<div class="dial-log">${recentShots
          .map(
            (s) =>
              `<span class="dial-chip ${s.score >= 90 ? 'god' : ''}">#${s.shotNumber} <b>${s.grindSetting.toFixed(1)}</b> · ${s.timeSec.toFixed(0)}s (${s.score})</span>`,
          )
          .join('')}</div>`
      : '';

  const primaryLabel = bagSession?.dialedIn ? 'Pull Again' : 'Dial Again';

  container.innerHTML = `
    <div class="result-card" id="result-card-sheet">
      ${
        bag
          ? `<div class="bag-banner">
              <div class="bag-banner-left">
                <span class="bag-name">${bag.name}</span>
                <span class="bag-roast roast-${bag.roast}">${formatRoastLabel(bag.roast)}</span>
              </div>
              ${dialBadge}
            </div>`
          : ''
      }
      <div class="result-top">
        <div class="result-score-inline">
          <span class="result-score">${grade.score}</span>
          <span class="result-out-of">/100</span>
          <span class="result-tier ${tierClass}">${grade.tier}</span>
        </div>
        ${
          grade.channeled && grade.channelClockText
            ? `<span class="result-flag">Channeled · ${grade.channelClockText}</span>`
            : `<span class="result-flag clean">Clean Pull</span>`
        }
      </div>

      <p class="result-verdict">“${grade.verdict}”</p>

      <div class="result-stats">
        <div class="stat-box">
          <span class="stat-k">DOSE → YIELD</span>
          <span class="stat-v">${grade.doseGrams.toFixed(1)}→${grade.yieldGrams.toFixed(1)}g</span>
        </div>
        <div class="stat-box">
          <span class="stat-k">TIME</span>
          <span class="stat-v">${grade.timeSec.toFixed(1)}s</span>
        </div>
        <div class="stat-box">
          <span class="stat-k">RATIO</span>
          <span class="stat-v">${grade.ratioText}</span>
        </div>
      </div>

      ${dialLogHtml}

      <div class="sparkline-wrap compact">
        <div class="sparkline-label">
          <span>FLOW PROFILE</span>
          <span>${targetLabel}</span>
        </div>
        ${buildFlowSparkline(shot)}
      </div>

      <div class="result-actions">
        <button id="btn-inspect-shot" class="secondary-btn" type="button">Cup</button>
        ${onNewBag ? '<button id="btn-new-bag" class="secondary-btn" type="button">New Bag</button>' : ''}
        <button id="btn-pull-another" class="primary-btn" type="button">${primaryLabel}</button>
      </div>
    </div>
    <div class="inspect-bar hidden" id="inspect-bar">
      <button id="btn-show-score" class="secondary-btn" type="button">Show Score (${grade.score})</button>
      <button id="btn-inspect-pull-another" class="primary-btn" type="button">${primaryLabel}</button>
    </div>
  `;

  container.classList.remove('hidden');
  const cardSheet = document.getElementById('result-card-sheet')!;
  const inspectBar = document.getElementById('inspect-bar')!;
  const btnInspect = document.getElementById('btn-inspect-shot');
  const btnShowScore = document.getElementById('btn-show-score');
  const btnPull = document.getElementById('btn-pull-another');
  const btnNewBag = document.getElementById('btn-new-bag');
  const btnInspectPull = document.getElementById('btn-inspect-pull-another');

  btnInspect?.addEventListener('click', () => {
    cardSheet.classList.add('hidden');
    inspectBar.classList.remove('hidden');
    onToggleInspect?.(true);
  });

  btnShowScore?.addEventListener('click', () => {
    inspectBar.classList.add('hidden');
    cardSheet.classList.remove('hidden');
    onToggleInspect?.(false);
  });

  const handleReset = () => {
    onToggleInspect?.(false);
    container.classList.add('hidden');
    onPullAnother();
  };

  btnPull?.addEventListener('click', handleReset);
  btnInspectPull?.addEventListener('click', handleReset);
  btnNewBag?.addEventListener('click', () => {
    onToggleInspect?.(false);
    container.classList.add('hidden');
    onNewBag?.();
  });
}
