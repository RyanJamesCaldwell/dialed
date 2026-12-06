import { EspressoScene, type QualityTier } from './scene/EspressoScene';
import { ExtractionVisuals } from './scene/ExtractionVisuals';
import { PrepVisuals, type GamePhase } from './scene/PrepVisuals';
import { BaristaStation, GRAMS_PER_BEAN } from './scene/BaristaStation';
import { SoundEngine } from './audio/soundEngine';
import {
  createDefaultPrep,
  createInitialShotState,
  stepExtraction,
  type PrepState,
  type ShotState,
} from './sim/extraction';
import { MACHINE_ORDER, getMachineProfile, type MachineId } from './sim/machines';
import { gradeShot } from './sim/grading';
import { renderResultCard } from './ui/resultCard';

const canvas = document.getElementById('scene-canvas') as HTMLCanvasElement;
const loaderEl = document.getElementById('loader') as HTMLDivElement;
const loaderFillEl = document.getElementById('loader-fill') as HTMLDivElement;
const loaderStatusEl = document.getElementById('loader-status') as HTMLDivElement;
const btnMachine = document.getElementById('btn-machine') as HTMLButtonElement;
const btnOverview = document.getElementById('btn-overview') as HTMLButtonElement;
const btnQuality = document.getElementById('btn-quality') as HTMLButtonElement;
const btnMute = document.getElementById('btn-mute') as HTMLButtonElement;
const scanHintEl = document.getElementById('scan-hint') as HTMLDivElement;
const phasePill = document.getElementById('phase-pill') as HTMLSpanElement;
const stepDots = Array.from(document.querySelectorAll<HTMLSpanElement>('#step-dots .dot'));
const telemetryEl = document.getElementById('telemetry') as HTMLDivElement;
const teleTime = document.getElementById('tele-time') as HTMLSpanElement;
const teleWeight = document.getElementById('tele-weight') as HTMLSpanElement;
const teleFlow = document.getElementById('tele-flow') as HTMLSpanElement;
const controlsLayer = document.getElementById('controls-layer') as HTMLElement;
const resultOverlay = document.getElementById('result-overlay') as HTMLElement;

const espressoScene = new EspressoScene(canvas);
const sound = new SoundEngine();
let extractionVisuals: ExtractionVisuals;
let prepVisuals: PrepVisuals;
let baristaStation: BaristaStation;

let phase: GamePhase = 'dose';
let machineId: MachineId = 'e61-bianca';
let cupBeanCount = 0; // Exact integer bean count (1 bean = 0.13g) -> zero 120Hz ProMotion rounding bugs!
let prep: PrepState = {
  ...createDefaultPrep(),
  machineId,
  doseGrams: 0.0,
  grindSetting: 4.2,
  distribution: 0.18,
  tampPressure: 0.0,
  tampTilt: 0.0,
  tiltAngleRad: Math.PI,
};
let shot: ShotState = createInitialShotState(prep);
let pumpHeld = false;
let shotCompleted = false;
let drippingOff = false;
let dripOffElapsed = 0;
let resultEnteredAtMs = 0;
let tampHeld = false;
let tampCalibratedClicked = false;
let grindHeld = false;
let grindProgress = 0; // 0 = empty portafilter under grinder, 1 = fully ground
let deviceTiltX = 0;
let deviceTiltY = 0;
let wdtCursor = { x: 0, y: 0, active: false };
let wdtPrevAngle: number | null = null;
let wdtOrbitAccum = 0;
let lastWdtSoundTime = 0;
let pullAbortController: AbortController | null = null;
let lastShadowInvalidateMs = 0;
let hadShadowMotion = false;
let machineSwitching = false;

function isShotActive(): boolean {
  return (
    phase === 'pull' &&
    (pumpHeld || drippingOff || shot.pumping || shot.flowRateGps > 0.005 || shot.streamStage !== 'idle')
  );
}

function syncMachineSwitchDisabled() {
  btnMachine.disabled = machineSwitching || isShotActive();
}

function syncMachineButton(id: MachineId) {
  const profile = getMachineProfile(id);
  btnMachine.textContent = id === 'linea-mini' ? 'LINEA' : 'E61';
  btnMachine.title = `${profile.name} (${profile.subtitle})`;
}

async function applyMachine(id: MachineId): Promise<void> {
  if (machineSwitching || id === machineId) return;
  machineSwitching = true;
  syncMachineSwitchDisabled();
  try {
    await espressoScene.setMachine(id);
    machineId = id;
    prep.machineId = id;
    const profile = getMachineProfile(id);
    syncMachineButton(id);
    sound.setMachinePumpMode(profile.pumpKind);
    espressoScene.updateMachineGauges(shot.pressureBar, 1.25, shot.pumpPulseAmp, 0);
  } catch (err) {
    console.error('Failed to switch machine:', err);
    syncMachineButton(machineId);
  } finally {
    machineSwitching = false;
    syncMachineSwitchDisabled();
  }
}
syncMachineButton(machineId);

function haptic(ms = 10) {
  try {
    navigator.vibrate?.(ms);
  } catch {
    // Ignore on browsers without vibrate
  }
}

function setCupBeanCount(nextCount: number) {
  cupBeanCount = Math.max(0, Math.min(168, Math.round(nextCount)));
  prep.doseGrams = Math.round(cupBeanCount * GRAMS_PER_BEAN * 10) / 10;
  syncDoseUI();
}

// Listen for mobile device tilt (DeviceOrientationEvent) during tamp
window.addEventListener('deviceorientation', (e) => {
  if (typeof e.gamma === 'number' && typeof e.beta === 'number') {
    deviceTiltX = Math.max(-1, Math.min(1, e.gamma / 22));
    deviceTiltY = Math.max(-1, Math.min(1, (e.beta - 45) / 22));
  }
});

function syncQualityButton(tier: QualityTier) {
  btnQuality.textContent = tier === 'high' ? 'HQ' : tier === 'balanced' ? 'BAL' : 'LQ';
  btnQuality.classList.toggle('low', tier === 'low');
  document.body.classList.toggle('perf-balanced', tier !== 'high');
}
syncQualityButton(espressoScene.quality);

let overviewActive = false;
let resultInspecting = false;

function cameraPresetForPhase(p: GamePhase) {
  if (p === 'dose') return 'dose' as const;
  if (p === 'grind') return 'grind' as const;
  if (p === 'distribute' || p === 'tamp') return 'prep' as const;
  if (p === 'result') return 'result' as const;
  return 'pull' as const;
}

function setOverviewMode(active: boolean) {
  overviewActive = active;
  btnOverview.classList.toggle('active', active);
  btnOverview.textContent = active ? 'BACK' : 'BAR';
  controlsLayer.classList.toggle('hidden', active);
  if (phase === 'result') {
    resultOverlay.classList.toggle('hidden', active);
  }
  if (active) {
    telemetryEl.classList.add('hidden');
    scanHintEl.textContent = 'DRAG TO SCAN WORKSTATION · TAP BACK TO RETURN';
    scanHintEl.classList.remove('hidden');
    espressoScene.setCameraPreset('overview');
  } else {
    scanHintEl.classList.add('hidden');
    if (phase === 'pull') telemetryEl.classList.remove('hidden');
    if (phase === 'result' && resultInspecting) {
      scanHintEl.textContent = 'DRAG TO ORBIT ESPRESSO GLASS';
      scanHintEl.classList.remove('hidden');
    }
    espressoScene.setCameraPreset(cameraPresetForPhase(phase));
  }
}

btnMachine.addEventListener('click', () => {
  if (machineSwitching || isShotActive()) return;
  sound.unlock();
  sound.playDialClick();
  haptic(10);
  const idx = MACHINE_ORDER.indexOf(machineId);
  const nextId = MACHINE_ORDER[(idx + 1) % MACHINE_ORDER.length];
  void applyMachine(nextId);
});

btnOverview.addEventListener('click', () => {
  setOverviewMode(!overviewActive);
});

// Touch / pointer drag on the 3D canvas:
// - BAR/Result mode: scans workstation or orbits poured espresso glass
// - Dose mode: drag left->right to scoop canister -> cup, drag right->left to return cup -> canister!
let scanDragging = false;
let scanLastX = 0;
let scanLastY = 0;
let doseDragStartX: number | null = null;

canvas.addEventListener('pointerdown', (e) => {
  espressoScene.requestRender(0.75);
  const mode = espressoScene.getCameraPreset();
  if (mode === 'overview' || mode === 'result' || mode === 'pull') {
    scanDragging = true;
    scanLastX = e.clientX;
    scanLastY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
    return;
  }
  if (phase === 'dose') {
    doseDragStartX = e.clientX;
    canvas.setPointerCapture(e.pointerId);
  }
});

canvas.addEventListener(
  'wheel',
  (e) => {
    if (phase === 'pull' && !overviewActive) {
      e.preventDefault();
      espressoScene.setPullZoom(espressoScene.getPullZoomTarget() - e.deltaY * 0.0025);
      syncMacroButton?.();
    }
  },
  { passive: false },
);

// Wake idle render loop on any interaction, and suspend audio when tab is hidden
window.addEventListener('pointerdown', () => espressoScene.requestRender(0.75), { passive: true });
window.addEventListener('input', () => espressoScene.requestRender(0.75), { passive: true });
document.addEventListener('visibilitychange', () => {
  sound.setBackgroundSuspended(document.hidden);
});

canvas.addEventListener('pointermove', (e) => {
  if (scanDragging) {
    const dx = e.clientX - scanLastX;
    const dy = e.clientY - scanLastY;
    scanLastX = e.clientX;
    scanLastY = e.clientY;
    espressoScene.addScanDelta(dx, dy);
    return;
  }
  if (phase === 'dose' && doseDragStartX !== null) {
    const dx = e.clientX - doseDragStartX;
    if (Math.abs(dx) > 36) {
      doseDragStartX = null;
      if (dx > 0) {
        triggerScoopToCup();
      } else {
        triggerScoopToCanister();
      }
    }
  }
});

const stopScanDrag = () => {
  scanDragging = false;
  doseDragStartX = null;
};
canvas.addEventListener('pointerup', stopScanDrag);
canvas.addEventListener('pointercancel', stopScanDrag);

btnQuality.addEventListener('click', () => {
  const next: QualityTier =
    espressoScene.quality === 'balanced'
      ? 'high'
      : espressoScene.quality === 'high'
        ? 'low'
        : 'balanced';
  espressoScene.setQuality(next);
  syncQualityButton(next);
});

btnMute.addEventListener('click', () => {
  const next = !sound.isMuted();
  sound.setMuted(next);
  btnMute.textContent = next ? 'OFF' : 'SFX';
  btnMute.classList.toggle('muted', next);
});

const STEP_ORDER: GamePhase[] = ['dose', 'grind', 'distribute', 'tamp', 'pull'];

function syncStepDots() {
  const idx = STEP_ORDER.indexOf(phase === 'lockin' ? 'pull' : phase === 'result' ? 'pull' : phase);
  stepDots.forEach((dot, i) => {
    dot.classList.toggle('done', i < idx || phase === 'result');
    dot.classList.toggle('active', i === idx && phase !== 'result');
  });
}

function setPhase(next: GamePhase) {
  phase = next;
  syncStepDots();
  overviewActive = false;
  resultInspecting = false;
  btnOverview.classList.remove('active');
  btnOverview.textContent = 'BAR';
  controlsLayer.classList.remove('hidden');
  scanHintEl.classList.add('hidden');
  espressoScene.setResultInspectMode(false);
  espressoScene.invalidateShadows();
  pullAbortController?.abort();
  pullAbortController = null;
  pumpHeld = false;
  drippingOff = false;
  dripOffElapsed = 0;
  tampHeld = false;
  grindHeld = false;
  sound.setGrinding(false);
  wdtCursor.active = false;
  if (next !== 'grind' && baristaStation?.isPouringToHopper()) {
    baristaStation.skipPourToHopper();
  }
  syncMachineSwitchDisabled();

  if (next === 'pull') {
    espressoScene.setCameraPreset('pull');
  } else {
    telemetryEl.classList.add('hidden');
    espressoScene.setCameraPreset(cameraPresetForPhase(next));
  }

  switch (next) {
    case 'dose':
      phasePill.textContent = '1 · WEIGH';
      renderDoseUI();
      break;
    case 'grind':
      phasePill.textContent = '2 · GRIND';
      grindProgress = 0;
      renderGrindUI();
      break;
    case 'distribute':
      phasePill.textContent = '3 · WDT';
      renderDistributeUI();
      break;
    case 'tamp':
      phasePill.textContent = '4 · TAMP';
      renderTampUI();
      break;
    case 'lockin':
      phasePill.textContent = 'LOCKING';
      controlsLayer.innerHTML = '';
      sound.playPortafilterLock();
      window.setTimeout(() => {
        if (phase === 'lockin') setPhase('pull');
      }, 650);
      break;
    case 'pull':
      phasePill.textContent = '5 · PULL';
      shot = createInitialShotState(prep);
      shotCompleted = false;
      drippingOff = false;
      dripOffElapsed = 0;
      extractionVisuals.reset();
      espressoScene.updateBasketFloor(0, prep.distribution, 0, prep.tiltAngleRad);
      espressoScene.updateScaleDisplay(0, 0, true);
      lastTeleTime = '';
      lastTeleWeight = '';
      lastTeleFlow = '';
      updateTelemetryUI();
      telemetryEl.classList.remove('hidden');
      renderPullUI();
      break;
    case 'result': {
      phasePill.textContent = 'GRADED';
      resultEnteredAtMs = performance.now();
      (extractionVisuals as ExtractionVisuals & { retireDrips?: () => void }).retireDrips?.();
      sound.silenceExtraction();
      controlsLayer.innerHTML = '';
      telemetryEl.classList.add('hidden');
      espressoScene.updateScaleDisplay(shot.yieldGrams, shot.elapsedSec, true);
      const grade = gradeShot(shot, prep);
      renderResultCard(resultOverlay, grade, shot, startNewRound, (inspecting) => {
        resultInspecting = inspecting;
        espressoScene.setResultInspectMode(inspecting);
        if (inspecting) {
          scanHintEl.textContent = 'DRAG TO ORBIT ESPRESSO GLASS';
          scanHintEl.classList.remove('hidden');
        } else {
          scanHintEl.classList.add('hidden');
        }
      });
      break;
    }
  }
}

function startNewRound() {
  cupBeanCount = 0;
  prep = {
    ...createDefaultPrep(),
    machineId,
    doseGrams: 0.0,
    grindSetting: 4.2,
    distribution: 0.18,
    tampPressure: 0.0,
    tampTilt: 0.0,
    tiltAngleRad: Math.PI,
  };
  grindProgress = 0;
  shot = createInitialShotState(prep);
  shotCompleted = false;
  drippingOff = false;
  dripOffElapsed = 0;
  extractionVisuals.reset();
  espressoScene.updateBasketFloor(0, prep.distribution, 0, prep.tiltAngleRad);
  espressoScene.updateScaleDisplay(0, 0, true);
  lastTeleTime = '';
  lastTeleWeight = '';
  lastTeleFlow = '';
  updateTelemetryUI();
  setPhase('dose');
}

function triggerScoopToCup() {
  if (phase !== 'dose' || baristaStation.isTransferring()) return;
  if (cupBeanCount >= 166) return;
  // Realistic barista scoop (~6.5g = 50 beans, or a half-scoop ~2.6g = 20 beans when approaching 18g)
  const beansToTarget = Math.round(18.0 / GRAMS_PER_BEAN) - cupBeanCount;
  const batch =
    beansToTarget > 0 && beansToTarget <= 26
      ? Math.max(8, Math.min(24, beansToTarget + Math.round((Math.random() - 0.5) * 6)))
      : Math.min(166 - cupBeanCount, 48 + Math.round((Math.random() - 0.5) * 6));
  const started = baristaStation.startScoopTransfer(
    'to_cup',
    batch,
    (delta) => {
      setCupBeanCount(cupBeanCount + delta);
      sound.playBeanClink();
    },
    () => syncDoseUI(),
  );
  if (started) {
    haptic(12);
    syncDoseUI();
  }
}

function triggerScoopToCanister() {
  if (phase !== 'dose' || baristaStation.isTransferring()) return;
  if (cupBeanCount <= 0) return;
  const batch = Math.min(cupBeanCount, cupBeanCount > 45 ? 34 : Math.max(8, Math.round(cupBeanCount * 0.45)));
  const started = baristaStation.startScoopTransfer(
    'to_canister',
    batch,
    (delta) => {
      setCupBeanCount(cupBeanCount + delta);
      sound.playBeanClink();
    },
    () => syncDoseUI(),
  );
  if (started) {
    haptic(10);
    syncDoseUI();
  }
}

function renderDoseUI() {
  const inRange = prep.doseGrams >= 16.0 && prep.doseGrams <= 20.0;
  controlsLayer.innerHTML = `
    <div class="control-card compact">
      <div class="control-header">
        <span class="control-title">Scoop Canister ↔ Cup</span>
        <span class="control-readout" id="dose-val">${prep.doseGrams.toFixed(1)}g <small>/ 18.0g</small></span>
      </div>
      <div class="control-hint">Tap or swipe right to scoop in · swipe left to scoop back</div>
      <div class="btn-row">
        <button id="btn-scoop-in" class="primary-btn" type="button">Scoop → Cup</button>
        <button id="btn-scoop-back" class="secondary-btn" type="button">← Return</button>
      </div>
      <div class="nudge-row">
        <button id="btn-bean-minus" class="micro-btn" type="button">−1 Bean</button>
        <span class="nudge-label" id="bean-count-label">${cupBeanCount} beans</span>
        <button id="btn-bean-plus" class="micro-btn" type="button">+1 Bean</button>
      </div>
      <button id="btn-next-grind" class="confirm-btn ${inRange ? '' : 'disabled'}" type="button" ${inRange ? '' : 'disabled'}>
        ${inRange ? 'Pour Into Grinder →' : 'Weigh 16–20g to Continue'}
      </button>
    </div>
  `;

  document.getElementById('btn-scoop-in')?.addEventListener('click', () => {
    sound.unlock();
    triggerScoopToCup();
  });

  document.getElementById('btn-scoop-back')?.addEventListener('click', () => {
    sound.unlock();
    triggerScoopToCanister();
  });

  document.getElementById('btn-bean-plus')?.addEventListener('click', () => {
    sound.unlock();
    if (cupBeanCount < 168) {
      setCupBeanCount(cupBeanCount + 1);
      baristaStation.triggerSingleBean(true);
      sound.playBeanClink();
      haptic(6);
    }
  });

  document.getElementById('btn-bean-minus')?.addEventListener('click', () => {
    sound.unlock();
    if (cupBeanCount > 0) {
      setCupBeanCount(cupBeanCount - 1);
      baristaStation.triggerSingleBean(false);
      sound.playBeanClink();
      haptic(6);
    }
  });

  document.getElementById('btn-next-grind')?.addEventListener('click', () => {
    if (prep.doseGrams < 16.0 || prep.doseGrams > 20.0) return;
    sound.unlock();
    sound.playDialClick();
    haptic(14);
    const beansToPour = cupBeanCount;
    setPhase('grind');
    baristaStation.startPourToHopper(beansToPour, {
      onPourTick: () => sound.playBeanPourTick(),
      onSetDown: () => sound.playCeramicTap(),
    });
  });

  syncDoseUI();
}

function syncDoseUI() {
  const valEl = document.getElementById('dose-val');
  const countEl = document.getElementById('bean-count-label');
  const btnScoopIn = document.getElementById('btn-scoop-in') as HTMLButtonElement | null;
  const btnScoopBack = document.getElementById('btn-scoop-back') as HTMLButtonElement | null;
  const btnNext = document.getElementById('btn-next-grind') as HTMLButtonElement | null;
  if (valEl) {
    valEl.innerHTML = `${prep.doseGrams.toFixed(1)}g <small>/ 18.0g</small>`;
    valEl.classList.toggle('sweet', Math.abs(prep.doseGrams - 18.0) <= 0.25);
  }
  if (countEl) {
    countEl.textContent = `${cupBeanCount} beans`;
  }
  const busy = baristaStation?.isTransferring() ?? false;
  if (btnScoopIn) {
    btnScoopIn.disabled = busy || cupBeanCount >= 166;
    btnScoopIn.textContent = busy ? 'Scooping…' : 'Scoop → Cup';
  }
  if (btnScoopBack) {
    btnScoopBack.disabled = busy || cupBeanCount <= 0;
  }
  if (btnNext) {
    const inRange = prep.doseGrams >= 16.0 && prep.doseGrams <= 20.0;
    btnNext.disabled = !inRange || busy;
    btnNext.classList.toggle('disabled', !inRange || busy);
    btnNext.textContent = inRange
      ? 'Pour Into Grinder →'
      : prep.doseGrams > 20.0
        ? 'Over 20g — Return Beans'
        : 'Weigh 16–20g to Continue';
  }
}

function renderGrindUI() {
  const describeGrind = (v: number) => {
    if (v < 2.2) return 'Turkish / Choke';
    if (v < 3.1) return 'Fine Espresso';
    if (v <= 4.0) return 'Sweet Spot';
    if (v < 5.8) return 'Medium-Coarse';
    return 'Coarse / Gusher';
  };

  controlsLayer.innerHTML = `
    <div class="control-card compact">
      <div class="control-header">
        <span class="control-title">Dial Collar &amp; Grind</span>
        <span class="control-readout" id="grind-val">${prep.grindSetting.toFixed(1)} · ${describeGrind(prep.grindSetting)}</span>
      </div>
      <div class="grind-collar-strip">
        <input id="grind-range" class="grind-range-input" type="range" min="1.0" max="9.0" step="0.1" value="${prep.grindSetting.toFixed(1)}" />
        <div class="grind-endpoints"><span>1.0 Fine</span><span>5.0</span><span>9.0 Coarse</span></div>
      </div>
      <div class="grind-prog-bar"><div class="grind-prog-fill" id="grind-prog-fill" style="width:${Math.round(grindProgress * 100)}%"></div></div>
      <button id="btn-grind" class="primary-btn" type="button">Hold to Grind (${prep.doseGrams.toFixed(1)}g)</button>
    </div>
  `;

  const range = document.getElementById('grind-range') as HTMLInputElement;
  const valEl = document.getElementById('grind-val') as HTMLSpanElement;
  const btnGrind = document.getElementById('btn-grind') as HTMLButtonElement;

  let lastClickStep = Math.round(prep.grindSetting * 5);

  range.addEventListener('input', () => {
    sound.unlock();
    const clamped = Math.round(Math.max(1.0, Math.min(9.0, parseFloat(range.value))) * 10) / 10;
    prep.grindSetting = clamped;
    valEl.textContent = `${clamped.toFixed(1)} · ${describeGrind(clamped)}`;
    const step = Math.round(clamped * 5);
    if (step !== lastClickStep) {
      lastClickStep = step;
      sound.playDialClick();
    }
  });

  const stopGrind = () => {
    if (!grindHeld) return;
    grindHeld = false;
    sound.setGrinding(false);
    btnGrind.classList.remove('pulling');
    if (grindProgress >= 0.99) {
      setPhase('distribute');
    } else {
      btnGrind.textContent = `Hold to Finish Grind (${Math.round(grindProgress * 100)}%)`;
    }
  };

  btnGrind.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    sound.unlock();
    if (baristaStation.isPouringToHopper()) {
      baristaStation.skipPourToHopper();
    }
    grindHeld = true;
    sound.setGrinding(true);
    btnGrind.setPointerCapture(e.pointerId);
    btnGrind.classList.add('pulling');
    btnGrind.textContent = 'Grinding Into Basket…';
  });
  btnGrind.addEventListener('pointerup', stopGrind);
  btnGrind.addEventListener('pointercancel', stopGrind);
}

function renderDistributeUI() {
  wdtOrbitAccum = 0;
  wdtPrevAngle = null;

  controlsLayer.innerHTML = `
    <div class="control-card">
      <div class="control-header">
        <span class="control-title">Distribute (WDT)</span>
        <span class="control-readout" id="wdt-status">Clumpy</span>
      </div>
      <div class="control-hint">Swipe in smooth circles to break clumps and level the bed</div>
      <div class="wdt-pad" id="wdt-pad">
        <div class="wdt-ring" id="wdt-ring">SWIRL</div>
        <div class="wdt-cursor-dot" id="wdt-dot"></div>
      </div>
      <button id="btn-next-tamp" class="primary-btn" type="button">Ready to Tamp</button>
    </div>
  `;

  const pad = document.getElementById('wdt-pad') as HTMLDivElement;
  const dot = document.getElementById('wdt-dot') as HTMLDivElement;
  const statusEl = document.getElementById('wdt-status') as HTMLSpanElement;

  const updateLabel = () => {
    if (prep.distribution < 0.42) statusEl.textContent = 'Clumpy';
    else if (prep.distribution < 0.72) statusEl.textContent = 'Leveling…';
    else if (prep.distribution < 0.9) statusEl.textContent = 'Even Bed';
    else statusEl.textContent = 'Silky Level';
  };
  updateLabel();

  const onSwipe = (clientX: number, clientY: number) => {
    const rect = pad.getBoundingClientRect();
    const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ny = ((clientY - rect.top) / rect.height) * 2 - 1;
    const mag = Math.hypot(nx, ny);
    const clampedX = mag > 1 ? nx / mag : nx;
    const clampedY = mag > 1 ? ny / mag : ny;

    // Counter-rotate swipe vector by portafilter's resting Y rotation (-0.45 rad) so WDT moves in screen space
    const c = Math.cos(-0.45);
    const s = Math.sin(-0.45);
    wdtCursor.x = clampedX * c - clampedY * s;
    wdtCursor.y = clampedX * s + clampedY * c;

    dot.style.opacity = '1';
    dot.style.left = `${((clampedX + 1) * 0.5) * 100}%`;
    dot.style.top = `${((clampedY + 1) * 0.5) * 100}%`;

    if (mag > 0.14) {
      const angle = Math.atan2(ny, nx);
      if (wdtPrevAngle !== null) {
        let delta = angle - wdtPrevAngle;
        if (delta > Math.PI) delta -= Math.PI * 2;
        if (delta < -Math.PI) delta += Math.PI * 2;
        wdtOrbitAccum += Math.abs(delta);
        // ~3 full smooth circles brings distribution from 0.18 up to 0.98
        prep.distribution = Math.min(0.99, 0.18 + (wdtOrbitAccum / (Math.PI * 6.2)) * 0.81);
        updateLabel();

        const now = performance.now();
        if (now - lastWdtSoundTime > 95) {
          lastWdtSoundTime = now;
          sound.playWdtRustle();
        }
      }
      wdtPrevAngle = angle;
    }
  };

  pad.addEventListener('pointerdown', (e) => {
    sound.unlock();
    wdtCursor.active = true;
    wdtPrevAngle = null;
    pad.setPointerCapture(e.pointerId);
    onSwipe(e.clientX, e.clientY);
  });
  pad.addEventListener('pointermove', (e) => {
    if (!wdtCursor.active) return;
    onSwipe(e.clientX, e.clientY);
  });
  const stopWdt = () => {
    wdtCursor.active = false;
    wdtPrevAngle = null;
    dot.style.opacity = '0';
  };
  pad.addEventListener('pointerup', stopWdt);
  pad.addEventListener('pointercancel', stopWdt);
  pad.addEventListener('lostpointercapture', stopWdt);

  document.getElementById('btn-next-tamp')?.addEventListener('click', () => {
    sound.unlock();
    sound.playDialClick();
    setPhase('tamp');
  });
}

function renderTampUI() {
  prep.tampPressure = 0;
  prep.tampTilt = 0;
  tampCalibratedClicked = false;

  controlsLayer.innerHTML = `
    <div class="control-card">
      <div class="control-header">
        <span class="control-title">Tamp Puck</span>
        <span class="control-readout" id="tamp-val">0 kg</span>
      </div>
      <div class="control-hint">Press & hold to 15 kg · Keep level (tilt phone or drag)</div>
      <div class="tamp-meters">
        <div class="tamp-bar-wrap">
          <div class="tamp-bar-label"><span>PRESSURE</span><span>TARGET 15 kg</span></div>
          <div class="tamp-bar">
            <div class="tamp-bar-sweet"></div>
            <div class="tamp-bar-fill" id="tamp-fill"></div>
          </div>
        </div>
        <div class="level-bubble-ring" title="Tamp level">
          <div class="level-bubble" id="tamp-bubble"></div>
        </div>
      </div>
      <button id="btn-tamp" class="primary-btn" type="button">Hold to Tamp</button>
    </div>
  `;

  const btnTamp = document.getElementById('btn-tamp') as HTMLButtonElement;
  let pointerOriginX = 0;
  let pointerOriginY = 0;

  btnTamp.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    sound.unlock();
    tampHeld = true;
    tampCalibratedClicked = false;
    pointerOriginX = e.clientX;
    pointerOriginY = e.clientY;
    btnTamp.setPointerCapture(e.pointerId);
    btnTamp.classList.add('pulling');
    btnTamp.textContent = 'Compacting… Keep Level';
    sound.playTampThud(false);
  });

  btnTamp.addEventListener('pointermove', (e) => {
    if (!tampHeld) return;
    const dx = Math.max(-1, Math.min(1, (e.clientX - pointerOriginX) / 70));
    const dy = Math.max(-1, Math.min(1, (e.clientY - pointerOriginY) / 70));
    const tx = Math.max(-1, Math.min(1, dx + deviceTiltX));
    const ty = Math.max(-1, Math.min(1, dy + deviceTiltY));
    prep.tampTilt = Math.min(1, Math.hypot(tx, ty));
    if (prep.tampTilt > 0.05) {
      prep.tiltAngleRad = Math.atan2(ty, tx);
    }
  });

  const finishTamp = () => {
    if (!tampHeld) return;
    tampHeld = false;
    btnTamp.classList.remove('pulling');
    if (prep.tampPressure >= 0.25) {
      setPhase('lockin');
    } else {
      btnTamp.textContent = 'Hold to Tamp';
    }
  };

  btnTamp.addEventListener('pointerup', finishTamp);
  btnTamp.addEventListener('pointercancel', finishTamp);
}

let syncMacroButton: (() => void) | null = null;
let lastTeleTime = '';
let lastTeleWeight = '';
let lastTeleFlow = '';

function renderPullUI() {
  controlsLayer.innerHTML = `
    <div class="control-card compact pull-dock">
      <div class="control-header">
        <span class="control-title">Pull Shot</span>
        <div class="pull-header-right">
          <button id="btn-macro" class="macro-pill" type="button" aria-label="Zoom under portafilter">MACRO</button>
          <span class="control-readout">Target ${(prep.doseGrams * 2).toFixed(0)}g</span>
        </div>
      </div>
      <div class="pull-macro-hint">Hold to pull · slide up for under-basket macro</div>
      <button id="btn-pull" class="primary-btn" type="button">Hold to Pull</button>
    </div>
  `;

  const btnPull = document.getElementById('btn-pull') as HTMLButtonElement;
  const btnMacro = document.getElementById('btn-macro') as HTMLButtonElement;

  const updateMacroBtn = () => {
    const z = espressoScene.getPullZoomTarget();
    btnMacro.classList.toggle('active', z > 0.35);
    btnMacro.textContent = z > 0.35 ? 'MACRO ON' : 'MACRO';
  };
  syncMacroButton = updateMacroBtn;
  updateMacroBtn();

  let pullPointerId: number | null = null;
  let pullStartY = 0;
  let pullStartZoom = 0;

  const startPump = (e: PointerEvent) => {
    e.preventDefault();
    if (shotCompleted || machineSwitching) return;
    sound.unlock();
    espressoScene.requestRender(1.0);
    pumpHeld = true;
    syncMachineSwitchDisabled();
    pullPointerId = e.pointerId;
    pullStartY = e.clientY;
    pullStartZoom = espressoScene.getPullZoomTarget();
    try {
      btnPull.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events without active pointer
    }
    btnPull.classList.add('pulling');
    btnPull.textContent =
      pullStartZoom > 0.35 ? 'Macro View · Slide Down to Zoom Out' : 'Pulling · Slide Up for Macro';
  };

  const movePump = (e: PointerEvent) => {
    if (!pumpHeld || pullPointerId !== e.pointerId) return;
    const deltaUp = pullStartY - e.clientY;
    if (Math.abs(deltaUp) > 8) {
      const nextZoom = Math.max(0, Math.min(1, pullStartZoom + deltaUp / 95));
      espressoScene.setPullZoom(nextZoom);
      updateMacroBtn();
      btnPull.textContent =
        nextZoom > 0.55
          ? 'Under-Basket Macro · Release to Stop'
          : 'Pulling · Slide Up for Macro';
    }
  };

  const stopPump = (e: Event) => {
    e.preventDefault();
    if (!pumpHeld) return;
    pumpHeld = false;
    pullPointerId = null;
    btnPull.classList.remove('pulling');
    if (shot.elapsedSec >= 0.4) {
      sound.playSolenoidExhale();
    }
    if (shot.elapsedSec >= 2.0) {
      shotCompleted = true;
      drippingOff = true;
      dripOffElapsed = 0;
      btnPull.disabled = true;
      btnPull.textContent = 'Finishing Drips…';
    } else {
      // Unconditional pump release even before first flow so pumpActive never sticks true
      shot.pumping = false;
      sound.updateExtraction(shot, 0);
      btnPull.textContent = 'Hold to Pull';
    }
    syncMachineSwitchDisabled();
  };

  pullAbortController?.abort();
  pullAbortController = new AbortController();
  const { signal } = pullAbortController;

  btnMacro.addEventListener(
    'click',
    () => {
      haptic(8);
      const next = espressoScene.getPullZoomTarget() > 0.35 ? 0 : 1;
      espressoScene.setPullZoom(next);
      updateMacroBtn();
    },
    { signal },
  );

  btnPull.addEventListener('pointerdown', startPump, { signal });
  btnPull.addEventListener('pointermove', movePump, { signal });
  window.addEventListener('pointerup', stopPump, { signal });
  window.addEventListener('pointercancel', stopPump, { signal });
}

function updateTelemetryUI() {
  const tStr = shot.elapsedSec.toFixed(1).padStart(4, '0');
  const wStr = shot.yieldGrams.toFixed(1).padStart(4, '0');
  const fStr = shot.flowRateGps.toFixed(1);
  if (tStr !== lastTeleTime) {
    lastTeleTime = tStr;
    teleTime.innerHTML = `${tStr}<small>s</small>`;
  }
  if (wStr !== lastTeleWeight) {
    lastTeleWeight = wStr;
    teleWeight.innerHTML = `${wStr}<small>g</small>`;
  }
  if (fStr !== lastTeleFlow) {
    lastTeleFlow = fStr;
    teleFlow.innerHTML = `${fStr}<small>g/s</small>`;
  }
  if (phase === 'pull' || phase === 'result') {
    espressoScene.updateScaleDisplay(shot.yieldGrams, shot.elapsedSec);
  }
}

function updateTampFrame(dt: number) {
  if (phase !== 'tamp') return;
  if (tampHeld) {
    prep.tampPressure = Math.min(1.0, prep.tampPressure + dt * 0.58);
    if (!tampCalibratedClicked && prep.tampPressure >= 0.72) {
      tampCalibratedClicked = true;
      sound.playTampThud(true);
    }
  }
  const fill = document.getElementById('tamp-fill');
  const val = document.getElementById('tamp-val');
  const bubble = document.getElementById('tamp-bubble');
  if (fill) fill.style.width = `${prep.tampPressure * 100}%`;
  if (val) val.textContent = `${Math.round(prep.tampPressure * 20)} kg`;
  if (bubble) {
    const bx = Math.cos(prep.tiltAngleRad) * prep.tampTilt * 16;
    const by = Math.sin(prep.tiltAngleRad) * prep.tampTilt * 16;
    bubble.style.transform = `translate(${bx.toFixed(1)}px, ${by.toFixed(1)}px)`;
    bubble.style.background = prep.tampTilt < 0.25 ? '#7dc486' : prep.tampTilt < 0.5 ? '#f0b873' : '#e06a50';
  }
}

function updateDoseAndGrindFrame(dt: number) {
  if (phase === 'grind' && grindHeld) {
    grindProgress = Math.min(1, grindProgress + dt * 0.42);
    const fill = document.getElementById('grind-prog-fill');
    if (fill) fill.style.width = `${Math.round(grindProgress * 100)}%`;
    if (grindProgress >= 1) {
      grindHeld = false;
      sound.setGrinding(false);
      haptic(16);
      setPhase('distribute');
    }
  }
}

async function boot() {
  try {
    await espressoScene.init((pct, label) => {
      loaderFillEl.style.width = `${pct}%`;
      loaderStatusEl.textContent = label;
    });

    extractionVisuals = new ExtractionVisuals(espressoScene.scene);
    prepVisuals = new PrepVisuals(espressoScene.portafilterGroup);
    baristaStation = new BaristaStation(espressoScene.scene);
    sound.setMachinePumpMode(getMachineProfile(machineId).pumpKind);
    espressoScene.ensureAnisotropyTangents();

    loaderStatusEl.textContent = 'Warming shaders…';
    await espressoScene.precompilePresets();

    setPhase('dose');
    espressoScene.snapCameraToPreset('dose');
    prepVisuals.snapToPhase('dose');
    espressoScene.updateScaleDisplay(0, 0, true);

    const getDistributionEvenness = () =>
      Math.max(0, Math.min(1, prep.distribution * (1 - prep.tampTilt * 0.45)));

    // Let EspressoScene sleep automatically when settled (zero GPU/CPU on static screens!)
    espressoScene.setActivityCheck(() => {
      if (pumpHeld || drippingOff || grindHeld || tampHeld || wdtCursor.active || phase === 'lockin') {
        return true;
      }
      if (baristaStation.hasActiveMotion()) return true;
      if (phase === 'pull' && (shot.pumping || shot.flowRateGps > 0.01 || shot.streamStage !== 'idle')) {
        return true;
      }
      return false;
    });

    espressoScene.onFrame((dt, elapsed) => {
      updateDoseAndGrindFrame(dt);
      updateTampFrame(dt);
      baristaStation.update(phase, prep, cupBeanCount, grindHeld, grindProgress, dt, elapsed);
      prepVisuals.update(phase, prep, grindProgress, wdtCursor, tampHeld, dt);

      // Coalesced shadow invalidation: skip stationary grind holds, throttle during motion, and fire once on settle
      const stationWithShadowCheck = baristaStation as BaristaStation & {
        hasShadowCasterMotion?: () => boolean;
      };
      const stationShadowMotion =
        typeof stationWithShadowCheck.hasShadowCasterMotion === 'function'
          ? stationWithShadowCheck.hasShadowCasterMotion()
          : baristaStation.hasActiveMotion();
      const shadowMovingNow =
        tampHeld || wdtCursor.active || phase === 'lockin' || stationShadowMotion;
      if (shadowMovingNow) {
        const nowMs = performance.now();
        if (nowMs - lastShadowInvalidateMs >= 50) {
          lastShadowInvalidateMs = nowMs;
          espressoScene.invalidateShadows();
        }
        hadShadowMotion = true;
      } else if (hadShadowMotion) {
        hadShadowMotion = false;
        espressoScene.invalidateShadows();
      }

      // Animate active machine paddle / lever & live damped pressure gauges
      const controlActive = phase === 'pull' && pumpHeld ? 1 : 0;
      espressoScene.setMachineControl(controlActive);
      espressoScene.updateMachineGauges(shot.pressureBar, 1.25, shot.pumpPulseAmp, elapsed);

      const distEvenness = getDistributionEvenness();

      if (phase === 'pull') {
        if (pumpHeld || drippingOff || shot.pumping || shot.flowRateGps > 0.005 || shot.streamStage !== 'idle') {
          stepExtraction(shot, prep, pumpHeld, dt);
          extractionVisuals.update(shot, dt, elapsed, espressoScene.basketWetnessUniform, {
            distributionEvenness: distEvenness,
            preInfusion: shot.saturation,
            flowRateGps: shot.flowRateGps,
            settleAgeSec: 0,
            steamIntensity: Math.min(1, shot.yieldGrams / 12),
          });
          espressoScene.updateBasketFloor(
            espressoScene.basketWetnessUniform.value,
            distEvenness,
            Math.min(1, shot.yieldGrams / 40),
            prep.tiltAngleRad,
          );
          sound.updateExtraction(shot, dt);
          updateTelemetryUI();
          syncMachineSwitchDisabled();

          if (drippingOff) {
            dripOffElapsed += dt;
            if (shot.flowRateGps < 0.04 || dripOffElapsed >= 4.0) {
              drippingOff = false;
              (extractionVisuals as ExtractionVisuals & { retireDrips?: () => void }).retireDrips?.();
              espressoScene.updateScaleDisplay(shot.yieldGrams, shot.elapsedSec, true);
              setPhase('result');
            }
          }
        }
      } else if (phase === 'result') {
        const settleAgeSec = Math.max(0, (performance.now() - resultEnteredAtMs) / 1000);
        const steamIntensity = Math.max(0, 1 - settleAgeSec / 1.9);
        extractionVisuals.setSettleAge(settleAgeSec);
        extractionVisuals.setSteamIntensity(steamIntensity);
      }
    });

    // Debug state controller for automated Playwright verification across every game state & machine
    (window as unknown as Record<string, unknown>).__DIALED__ = {
      scene: espressoScene,
      ready: true,
      getRenderCount: () => espressoScene.getRenderCount(),
      async debugSetState(state: string, nextMachineId?: MachineId) {
        if (nextMachineId && nextMachineId !== machineId) {
          await applyMachine(nextMachineId);
        }
        (
          baristaStation as BaristaStation & { resetTransientAnimations?: () => void }
        ).resetTransientAnimations?.();
        resultOverlay.classList.add('hidden');
        const syncDebugPullVisuals = (elapsedSec: number) => {
          const distEvenness = getDistributionEvenness();
          espressoScene.setMachineControl(pumpHeld ? 1 : 0);
          espressoScene.updateMachineGauges(shot.pressureBar, 1.25, shot.pumpPulseAmp, elapsedSec);
          extractionVisuals.update(shot, 0.016, elapsedSec, espressoScene.basketWetnessUniform, {
            distributionEvenness: distEvenness,
            preInfusion: shot.saturation,
            flowRateGps: shot.flowRateGps,
            settleAgeSec: 0,
            steamIntensity: Math.min(1, shot.yieldGrams / 12),
          });
          espressoScene.updateBasketFloor(
            espressoScene.basketWetnessUniform.value,
            distEvenness,
            Math.min(1, shot.yieldGrams / 40),
            prep.tiltAngleRad,
          );
          updateTelemetryUI();
          espressoScene.updateScaleDisplay(shot.yieldGrams, shot.elapsedSec, true);
        };

        if (state === 'dose') {
          cupBeanCount = 110; // ~14.3g
          prep = { ...createDefaultPrep(), machineId, doseGrams: 14.3, distribution: 0.18, tampPressure: 0 };
          grindProgress = 0;
          setPhase('dose');
          espressoScene.snapCameraToPreset('dose');
          prepVisuals.snapToPhase('dose');
          baristaStation.update('dose', prep, cupBeanCount, false, 0, 0.016, 2.0);
          prepVisuals.update('dose', prep, 0, wdtCursor, false, 0.016);
        } else if (state === 'grind') {
          cupBeanCount = 138;
          prep = { ...createDefaultPrep(), machineId, doseGrams: 18.0, grindSetting: 3.5, distribution: 0.18 };
          setPhase('grind');
          grindProgress = 0.55;
          grindHeld = true;
          espressoScene.snapCameraToPreset('grind');
          prepVisuals.snapToPhase('grind');
          baristaStation.update('grind', prep, cupBeanCount, true, 0.55, 0.016, 3.0);
          prepVisuals.update('grind', prep, 0.55, wdtCursor, false, 0.016);
        } else if (state === 'distribute' || state === 'distribute-silky') {
          cupBeanCount = 138;
          const dist = state === 'distribute-silky' ? 0.98 : 0.35;
          prep = { ...createDefaultPrep(), machineId, doseGrams: 18.0, grindSetting: 3.5, distribution: dist };
          grindProgress = 1;
          wdtCursor = { x: 0.25, y: 0.15, active: true };
          setPhase('distribute');
          espressoScene.snapCameraToPreset('prep');
          prepVisuals.snapToPhase('distribute');
          prepVisuals.update('distribute', prep, 1, wdtCursor, false, 0.5);
        } else if (state === 'tamp') {
          cupBeanCount = 138;
          prep = { ...createDefaultPrep(), machineId, doseGrams: 18.0, grindSetting: 3.5, distribution: 0.96 };
          grindProgress = 1;
          setPhase('tamp');
          prep.tampPressure = 0.74;
          prep.tampTilt = 0.06;
          espressoScene.snapCameraToPreset('prep');
          prepVisuals.snapToPhase('tamp');
          tampHeld = true;
          updateTampFrame(0.016);
          prepVisuals.update('tamp', prep, 1, wdtCursor, true, 0.016);
        } else if (state === 'pull-good' || state === 'pull-mid' || state === 'pull-macro') {
          prep = { ...createDefaultPrep(), machineId };
          grindProgress = 1;
          setPhase('pull');
          espressoScene.snapCameraToPreset('pull');
          prepVisuals.snapToPhase('pull');
          shot = createInitialShotState(prep);
          for (let i = 0; i < 420; i++) stepExtraction(shot, prep, true, 0.05); // 21s
          pumpHeld = true;
          if (state === 'pull-macro') {
            espressoScene.setPullZoom(1);
            syncMacroButton?.();
          }
          prepVisuals.update('pull', prep, 1, wdtCursor, false, 0.016);
          syncDebugPullVisuals(21.0);
        } else if (state === 'pull-channeling') {
          prep = {
            ...createDefaultPrep(),
            machineId,
            grindSetting: 4.5,
            distribution: 0.2,
            tampTilt: 0.85,
            tiltAngleRad: Math.PI, // 9 o'clock
          };
          grindProgress = 1;
          setPhase('pull');
          espressoScene.snapCameraToPreset('pull');
          prepVisuals.snapToPhase('pull');
          shot = createInitialShotState(prep);
          for (let i = 0; i < 280; i++) stepExtraction(shot, prep, true, 0.05); // 14s
          pumpHeld = true;
          prepVisuals.update('pull', prep, 1, wdtCursor, false, 0.016);
          syncDebugPullVisuals(14.0);
        } else if (state === 'pull-ready') {
          pumpHeld = false;
          setPhase('pull');
          espressoScene.snapCameraToPreset('pull');
          prepVisuals.snapToPhase('pull');
        } else if (state === 'overview') {
          prep = { ...createDefaultPrep(), machineId };
          grindProgress = 1;
          setPhase('pull');
          prepVisuals.snapToPhase('pull');
          shot = createInitialShotState(prep);
          for (let i = 0; i < 420; i++) stepExtraction(shot, prep, true, 0.05);
          syncDebugPullVisuals(21.0);
          setOverviewMode(true);
          espressoScene.snapCameraToPreset('overview');
        } else if (state === 'result-good') {
          prep = { ...createDefaultPrep(), machineId };
          grindProgress = 1;
          prepVisuals.snapToPhase('pull');
          shot = createInitialShotState(prep);
          for (let i = 0; i < 550; i++) stepExtraction(shot, prep, true, 0.05); // 27.5s -> ~36g
          for (let i = 0; i < 50; i++) stepExtraction(shot, prep, false, 0.05); // finish drips cleanly
          pumpHeld = false;
          syncDebugPullVisuals(30.0);
          setPhase('result');
          espressoScene.snapCameraToPreset('result');
        } else if (state === 'result-channeling') {
          prep = {
            ...createDefaultPrep(),
            machineId,
            grindSetting: 5.2,
            distribution: 0.22,
            tampTilt: 0.82,
            tiltAngleRad: Math.PI, // 9 o'clock
          };
          grindProgress = 1;
          espressoScene.snapCameraToPreset('pull');
          prepVisuals.snapToPhase('pull');
          shot = createInitialShotState(prep);
          for (let i = 0; i < 340; i++) stepExtraction(shot, prep, true, 0.05); // 17s fast channeled
          for (let i = 0; i < 50; i++) stepExtraction(shot, prep, false, 0.05);
          pumpHeld = false;
          syncDebugPullVisuals(19.5);
          setPhase('result');
          espressoScene.snapCameraToPreset('result');
        }
      },
    };

    requestAnimationFrame(() => {
      loaderEl.classList.add('hidden');
    });
  } catch (err) {
    console.error('Failed to boot Dialed:', err);
    loaderStatusEl.textContent = 'WebGPU/WebGL2 unavailable on this device.';
  }
}

boot();
