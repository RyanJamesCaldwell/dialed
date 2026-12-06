import { EspressoScene, type QualityTier } from './scene/EspressoScene';
import { ExtractionVisuals } from './scene/ExtractionVisuals';
import { PrepVisuals, type GamePhase } from './scene/PrepVisuals';
import { BaristaStation } from './scene/BaristaStation';
import { SoundEngine } from './audio/soundEngine';
import {
  createDefaultPrep,
  createInitialShotState,
  stepExtraction,
  type PrepState,
  type ShotState,
} from './sim/extraction';
import { gradeShot } from './sim/grading';
import { renderResultCard } from './ui/resultCard';

const canvas = document.getElementById('scene-canvas') as HTMLCanvasElement;
const loaderEl = document.getElementById('loader') as HTMLDivElement;
const loaderFillEl = document.getElementById('loader-fill') as HTMLDivElement;
const loaderStatusEl = document.getElementById('loader-status') as HTMLDivElement;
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
let prep: PrepState = {
  ...createDefaultPrep(),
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
let tampHeld = false;
let tampCalibratedClicked = false;
let scoopHeld = false;
let scoopBeanTimer = 0;
let grindHeld = false;
let grindProgress = 0; // 0 = empty portafilter under grinder, 1 = fully ground!
let deviceTiltX = 0;
let deviceTiltY = 0;
let wdtCursor = { x: 0, y: 0, active: false };
let wdtPrevAngle: number | null = null;
let wdtOrbitAccum = 0;
let lastWdtSoundTime = 0;

// Listen for mobile device tilt (DeviceOrientationEvent) during tamp
window.addEventListener('deviceorientation', (e) => {
  if (typeof e.gamma === 'number' && typeof e.beta === 'number') {
    deviceTiltX = Math.max(-1, Math.min(1, e.gamma / 22));
    deviceTiltY = Math.max(-1, Math.min(1, (e.beta - 45) / 22));
  }
});

function syncQualityButton(tier: QualityTier) {
  btnQuality.textContent = tier === 'high' ? 'HQ' : 'LQ';
  btnQuality.classList.toggle('low', tier === 'low');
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

btnOverview.addEventListener('click', () => {
  sound.unlock();
  setOverviewMode(!overviewActive);
});

// Touch / pointer drag on the 3D canvas scans the workstation (BAR mode) or orbits the poured espresso (Result mode)
let scanDragging = false;
let scanLastX = 0;
let scanLastY = 0;

canvas.addEventListener('pointerdown', (e) => {
  const mode = espressoScene.getCameraPreset();
  if (mode !== 'overview' && mode !== 'result') return;
  scanDragging = true;
  scanLastX = e.clientX;
  scanLastY = e.clientY;
  canvas.setPointerCapture(e.pointerId);
});

canvas.addEventListener('pointermove', (e) => {
  if (!scanDragging) return;
  const dx = e.clientX - scanLastX;
  const dy = e.clientY - scanLastY;
  scanLastX = e.clientX;
  scanLastY = e.clientY;
  espressoScene.addScanDelta(dx, dy);
});

const stopScanDrag = () => {
  scanDragging = false;
};
canvas.addEventListener('pointerup', stopScanDrag);
canvas.addEventListener('pointercancel', stopScanDrag);

btnQuality.addEventListener('click', () => {
  const next: QualityTier = espressoScene.quality === 'high' ? 'low' : 'high';
  espressoScene.setQuality(next);
  syncQualityButton(next);
});

btnMute.addEventListener('click', () => {
  sound.unlock();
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
  pumpHeld = false;
  tampHeld = false;
  scoopHeld = false;
  grindHeld = false;
  sound.setGrinding(false);
  wdtCursor.active = false;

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
      extractionVisuals.reset();
      telemetryEl.classList.remove('hidden');
      renderPullUI();
      break;
    case 'result': {
      phasePill.textContent = 'GRADED';
      sound.silenceExtraction();
      controlsLayer.innerHTML = '';
      telemetryEl.classList.add('hidden');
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
  prep = {
    ...createDefaultPrep(),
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
  extractionVisuals.reset();
  espressoScene.updateScaleDisplay(0, 0);
  setPhase('dose');
}

function renderDoseUI() {
  const inRange = prep.doseGrams >= 16.0 && prep.doseGrams <= 20.0;
  controlsLayer.innerHTML = `
    <div class="control-card compact">
      <div class="control-header">
        <span class="control-title">Scoop &amp; Weigh Beans</span>
        <span class="control-readout" id="dose-val">${prep.doseGrams.toFixed(1)}g <small>/ 18.0g</small></span>
      </div>
      <div class="btn-row">
        <button id="btn-scoop" class="primary-btn" type="button">Hold to Scoop</button>
        <button id="btn-remove-bean" class="secondary-btn" type="button">-1 Bean</button>
      </div>
      <button id="btn-next-grind" class="confirm-btn ${inRange ? '' : 'disabled'}" type="button" ${inRange ? '' : 'disabled'}>
        ${inRange ? 'Pour Into Grinder →' : 'Scoop 16–20g to Continue'}
      </button>
    </div>
  `;

  const btnScoop = document.getElementById('btn-scoop') as HTMLButtonElement;
  const btnRemove = document.getElementById('btn-remove-bean') as HTMLButtonElement;
  const btnNext = document.getElementById('btn-next-grind') as HTMLButtonElement;

  const stopScoop = () => {
    scoopHeld = false;
    btnScoop.classList.remove('pulling');
    btnScoop.textContent = 'Hold to Scoop';
  };

  btnScoop.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    sound.unlock();
    scoopHeld = true;
    scoopBeanTimer = 0;
    btnScoop.setPointerCapture(e.pointerId);
    btnScoop.classList.add('pulling');
    btnScoop.textContent = 'Scooping Beans…';
  });
  btnScoop.addEventListener('pointerup', stopScoop);
  btnScoop.addEventListener('pointercancel', stopScoop);

  btnRemove.addEventListener('click', () => {
    sound.unlock();
    if (prep.doseGrams >= 0.2) {
      prep.doseGrams = Math.max(0, Math.round((prep.doseGrams - 0.2) * 10) / 10);
      sound.playBeanClink();
      syncDoseUI();
    }
  });

  btnNext.addEventListener('click', () => {
    if (prep.doseGrams < 16.0 || prep.doseGrams > 20.0) return;
    sound.unlock();
    sound.playDialClick();
    setPhase('grind');
  });
}

function syncDoseUI() {
  const valEl = document.getElementById('dose-val');
  const btnNext = document.getElementById('btn-next-grind') as HTMLButtonElement | null;
  if (valEl) {
    valEl.innerHTML = `${prep.doseGrams.toFixed(1)}g <small>/ 18.0g</small>`;
    valEl.classList.toggle('sweet', Math.abs(prep.doseGrams - 18.0) <= 0.25);
  }
  if (btnNext) {
    const inRange = prep.doseGrams >= 16.0 && prep.doseGrams <= 20.0;
    btnNext.disabled = !inRange;
    btnNext.classList.toggle('disabled', !inRange);
    btnNext.textContent = inRange
      ? 'Pour Into Grinder →'
      : prep.doseGrams > 20.0
        ? 'Over 20g — Remove Beans'
        : 'Scoop 16–20g to Continue';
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

    wdtCursor.x = clampedX;
    wdtCursor.y = clampedY;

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
  pad.addEventListener('pointerup', () => {
    wdtCursor.active = false;
    dot.style.opacity = '0';
  });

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

function renderPullUI() {
  controlsLayer.innerHTML = `
    <div class="control-card compact pull-dock">
      <div class="control-header">
        <span class="control-title">Pull Shot</span>
        <span class="control-readout">Target ${(prep.doseGrams * 2).toFixed(0)}g</span>
      </div>
      <button id="btn-pull" class="primary-btn" type="button">Hold to Pull</button>
    </div>
  `;

  const btnPull = document.getElementById('btn-pull') as HTMLButtonElement;

  const startPump = (e: Event) => {
    e.preventDefault();
    if (shotCompleted) return;
    sound.unlock();
    pumpHeld = true;
    btnPull.classList.add('pulling');
    btnPull.textContent = 'Pulling… Release to Stop';
  };

  const stopPump = (e: Event) => {
    e.preventDefault();
    if (!pumpHeld) return;
    pumpHeld = false;
    btnPull.classList.remove('pulling');
    if (shot.elapsedSec >= 2.0) {
      shotCompleted = true;
      btnPull.disabled = true;
      btnPull.textContent = 'Finishing Drips…';
      window.setTimeout(() => {
        if (phase === 'pull') setPhase('result');
      }, 650);
    } else {
      btnPull.textContent = 'Hold to Pull';
    }
  };

  btnPull.addEventListener('pointerdown', startPump);
  window.addEventListener('pointerup', stopPump);
  window.addEventListener('pointercancel', stopPump);
}

function updateTelemetryUI() {
  teleTime.innerHTML = `${shot.elapsedSec.toFixed(1).padStart(4, '0')}<small>s</small>`;
  teleWeight.innerHTML = `${shot.yieldGrams.toFixed(1).padStart(4, '0')}<small>g</small>`;
  teleFlow.innerHTML = `${shot.flowRateGps.toFixed(1)}<small>g/s</small>`;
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
  if (phase === 'dose' && scoopHeld) {
    if (prep.doseGrams < 21.5) {
      // Smooth pouring rate: ~4.8 g/s so player can nail 18.0 g in ~3.7s
      prep.doseGrams = Math.min(21.5, Math.round((prep.doseGrams + dt * 4.8) * 10) / 10);
      syncDoseUI();
      scoopBeanTimer -= dt;
      if (scoopBeanTimer <= 0) {
        scoopBeanTimer = 0.085;
        baristaStation.triggerBeanDrop(3);
        sound.playBeanClink();
      }
    }
  }
  if (phase === 'grind' && grindHeld) {
    grindProgress = Math.min(1, grindProgress + dt * 0.42);
    const fill = document.getElementById('grind-prog-fill');
    if (fill) fill.style.width = `${Math.round(grindProgress * 100)}%`;
    if (grindProgress >= 1) {
      grindHeld = false;
      sound.setGrinding(false);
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
    espressoScene.ensureAnisotropyTangents();

    setPhase('dose');
    espressoScene.snapCameraToPreset('dose');
    prepVisuals.snapToPhase('dose');
    espressoScene.updateScaleDisplay(0, 0);

    espressoScene.onFrame((dt, elapsed) => {
      updateDoseAndGrindFrame(dt);
      updateTampFrame(dt);
      baristaStation.update(phase, prep, scoopHeld, grindHeld, grindProgress, dt, elapsed);
      prepVisuals.update(phase, prep, grindProgress, wdtCursor, tampHeld, dt);

      if (phase === 'pull' || phase === 'result') {
        stepExtraction(shot, prep, pumpHeld, dt);
        extractionVisuals.update(shot, dt, elapsed, espressoScene.basketWetnessUniform);
        sound.updateExtraction(shot, dt);
        updateTelemetryUI();
      }
    });

    // Debug state controller for automated Playwright verification across every game state
    (window as unknown as Record<string, unknown>).__DIALED__ = {
      scene: espressoScene,
      ready: true,
      debugSetState(state: string) {
        resultOverlay.classList.add('hidden');
        if (state === 'dose') {
          prep = { ...createDefaultPrep(), doseGrams: 14.2, distribution: 0.18, tampPressure: 0 };
          grindProgress = 0;
          setPhase('dose');
          scoopHeld = true;
          baristaStation.triggerBeanDrop(8);
          espressoScene.snapCameraToPreset('dose');
          prepVisuals.snapToPhase('dose');
          baristaStation.update('dose', prep, true, false, 0, 0.15, 2.0);
          prepVisuals.update('dose', prep, 0, wdtCursor, false, 0.016);
        } else if (state === 'grind') {
          prep = { ...createDefaultPrep(), doseGrams: 18.0, grindSetting: 3.5, distribution: 0.18 };
          setPhase('grind');
          grindProgress = 0.55;
          grindHeld = true;
          espressoScene.snapCameraToPreset('grind');
          prepVisuals.snapToPhase('grind');
          baristaStation.update('grind', prep, false, true, 0.55, 0.016, 3.0);
          prepVisuals.update('grind', prep, 0.55, wdtCursor, false, 0.016);
        } else if (state === 'distribute') {
          prep = { ...createDefaultPrep(), doseGrams: 18.0, grindSetting: 3.5, distribution: 0.32 };
          grindProgress = 1;
          wdtCursor = { x: 0.35, y: 0.2, active: true };
          setPhase('distribute');
          espressoScene.snapCameraToPreset('prep');
          prepVisuals.snapToPhase('distribute');
          prepVisuals.update('distribute', prep, 1, wdtCursor, false, 0.016);
        } else if (state === 'tamp') {
          prep = { ...createDefaultPrep(), doseGrams: 18.0, grindSetting: 3.5, distribution: 0.92 };
          grindProgress = 1;
          setPhase('tamp');
          prep.tampPressure = 0.74;
          prep.tampTilt = 0.06;
          espressoScene.snapCameraToPreset('prep');
          prepVisuals.snapToPhase('tamp');
          tampHeld = true;
          updateTampFrame(0.016);
          prepVisuals.update('tamp', prep, 1, wdtCursor, true, 0.016);
        } else if (state === 'pull-good' || state === 'pull-mid') {
          prep = createDefaultPrep();
          grindProgress = 1;
          setPhase('pull');
          espressoScene.snapCameraToPreset('pull');
          prepVisuals.snapToPhase('pull');
          shot = createInitialShotState(prep);
          for (let i = 0; i < 420; i++) stepExtraction(shot, prep, true, 0.05); // 21s
          pumpHeld = true;
          prepVisuals.update('pull', prep, 1, wdtCursor, false, 0.016);
          extractionVisuals.update(shot, 0.016, 21.0, espressoScene.basketWetnessUniform);
          updateTelemetryUI();
        } else if (state === 'pull-channeling') {
          prep = {
            ...createDefaultPrep(),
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
          extractionVisuals.update(shot, 0.016, 14.0, espressoScene.basketWetnessUniform);
          updateTelemetryUI();
        } else if (state === 'overview') {
          prep = createDefaultPrep();
          grindProgress = 1;
          setPhase('pull');
          prepVisuals.snapToPhase('pull');
          shot = createInitialShotState(prep);
          for (let i = 0; i < 420; i++) stepExtraction(shot, prep, true, 0.05);
          extractionVisuals.update(shot, 0.016, 21.0, espressoScene.basketWetnessUniform);
          setOverviewMode(true);
          espressoScene.snapCameraToPreset('overview');
        } else if (state === 'result-good') {
          prep = createDefaultPrep();
          grindProgress = 1;
          prepVisuals.snapToPhase('pull');
          shot = createInitialShotState(prep);
          for (let i = 0; i < 550; i++) stepExtraction(shot, prep, true, 0.05); // 27.5s -> ~36g
          pumpHeld = false;
          extractionVisuals.update(shot, 0.016, 27.5, espressoScene.basketWetnessUniform);
          setPhase('result');
          espressoScene.snapCameraToPreset('result');
        } else if (state === 'result-channeling') {
          prep = {
            ...createDefaultPrep(),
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
          pumpHeld = false;
          extractionVisuals.update(shot, 0.016, 17.0, espressoScene.basketWetnessUniform);
          setPhase('result');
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
