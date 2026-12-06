import type { ShotState } from '../sim/extraction';
import type { PumpKind } from '../sim/machines';

/**
 * 100% procedural Web Audio soundscape for Dialed.
 * Generates machine-aware pump hum, solenoid exhale, portafilter lock-in click,
 * tamp thud, grinder burst, bean pour & ceramic taps, WDT rustle, drips-to-trickle
 * with cup fill-pitch resonance, and channeling hiss/sputter with zero external audio files.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  // Continuous extraction nodes
  private pumpOsc1: OscillatorNode | null = null;
  private pumpOsc2: OscillatorNode | null = null;
  private pumpOsc2Gain: GainNode | null = null;
  private pumpFilter: BiquadFilterNode | null = null;
  private pumpChassisFilter: BiquadFilterNode | null = null;
  private pumpGain: GainNode | null = null;

  private trickleGain: GainNode | null = null;
  private trickleFilter: BiquadFilterNode | null = null;
  private fillResFilter: BiquadFilterNode | null = null;

  private channelGain: GainNode | null = null;
  private channelFilter: BiquadFilterNode | null = null;

  private grinderOsc: OscillatorNode | null = null;
  private grinderNoise: AudioBufferSourceNode | null = null;
  private grinderGain: GainNode | null = null;

  private pumpMode: PumpKind = 'vibe';
  private dripTimer = 0;
  private muted = false;
  private backgroundSuspended = false;

  // Idle auto-suspend tracking
  private tailEndTime = 0;
  private pumpActive = false;
  private grinderActive = false;
  private extractionAudioActive = false;
  private idleSuspendTimer: number | null = null;

  unlock(): void {
    if (this.ctx) {
      if (!this.muted && !this.backgroundSuspended && this.ctx.state === 'suspended') {
        void this.ctx.resume();
        this.scheduleIdleSuspend();
      }
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    this.ctx = ctx;

    const master = ctx.createGain();
    master.gain.value = this.muted ? 0 : 0.72;
    master.connect(ctx.destination);
    this.masterGain = master;

    // Shared 2-second white noise buffer
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = buf;

    this.initContinuousNodes(ctx, master, buf);
    this.applyPumpModeTimbre();
    this.markTail(0.05);
  }

  private initContinuousNodes(ctx: AudioContext, master: GainNode, buf: AudioBuffer): void {
    // 1. Machine-aware espresso pump hum (vibe: 60Hz saw + 120Hz buzz + chassis resonance;
    //    rotary: quieter, deeper, silky sine whir)
    const pumpGain = ctx.createGain();
    pumpGain.gain.value = 0;

    const pumpFilter = ctx.createBiquadFilter();
    pumpFilter.type = 'lowpass';
    pumpFilter.frequency.value = 210;
    pumpFilter.Q.value = 2.4;

    const pumpChassisFilter = ctx.createBiquadFilter();
    pumpChassisFilter.type = 'peaking';
    pumpChassisFilter.frequency.value = 180;
    pumpChassisFilter.Q.value = 3.2;
    pumpChassisFilter.gain.value = 4.5;

    const osc1 = ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc1.frequency.value = 60;

    const osc2 = ctx.createOscillator();
    osc2.type = 'triangle';
    osc2.frequency.value = 120;

    const osc2Gain = ctx.createGain();
    osc2Gain.gain.value = 0.45;

    osc1.connect(pumpFilter);
    osc2.connect(osc2Gain);
    osc2Gain.connect(pumpFilter);
    pumpFilter.connect(pumpChassisFilter);
    pumpChassisFilter.connect(pumpGain);
    pumpGain.connect(master);

    osc1.start();
    osc2.start();

    this.pumpOsc1 = osc1;
    this.pumpOsc2 = osc2;
    this.pumpOsc2Gain = osc2Gain;
    this.pumpFilter = pumpFilter;
    this.pumpChassisFilter = pumpChassisFilter;
    this.pumpGain = pumpGain;

    // 2. Steady velvety espresso trickle into glass cup + resonant cavity fill-pitch filter
    const trickleSrc = ctx.createBufferSource();
    trickleSrc.buffer = buf;
    trickleSrc.loop = true;

    const trickleFilter = ctx.createBiquadFilter();
    trickleFilter.type = 'bandpass';
    trickleFilter.frequency.value = 1450;
    trickleFilter.Q.value = 1.6;

    const fillResFilter = ctx.createBiquadFilter();
    fillResFilter.type = 'bandpass';
    fillResFilter.frequency.value = 540;
    fillResFilter.Q.value = 4.2;

    const fillResGain = ctx.createGain();
    fillResGain.gain.value = 0.55;

    const trickleGain = ctx.createGain();
    trickleGain.gain.value = 0;

    trickleSrc.connect(trickleFilter);
    trickleFilter.connect(trickleGain);
    trickleSrc.connect(fillResFilter);
    fillResFilter.connect(fillResGain);
    fillResGain.connect(trickleGain);
    trickleGain.connect(master);
    trickleSrc.start();

    this.trickleFilter = trickleFilter;
    this.fillResFilter = fillResFilter;
    this.trickleGain = trickleGain;

    // 3. Channeling hiss & sputter
    const chanSrc = ctx.createBufferSource();
    chanSrc.buffer = buf;
    chanSrc.loop = true;

    const chanFilter = ctx.createBiquadFilter();
    chanFilter.type = 'highpass';
    chanFilter.frequency.value = 2800;
    chanFilter.Q.value = 1.2;

    const chanGain = ctx.createGain();
    chanGain.gain.value = 0;

    chanSrc.connect(chanFilter);
    chanFilter.connect(chanGain);
    chanGain.connect(master);
    chanSrc.start();

    this.channelFilter = chanFilter;
    this.channelGain = chanGain;
  }

  private applyPumpModeTimbre(): void {
    if (!this.ctx || !this.pumpOsc1 || !this.pumpOsc2 || !this.pumpOsc2Gain || !this.pumpFilter || !this.pumpChassisFilter) {
      return;
    }
    const now = this.ctx.currentTime;
    if (this.pumpMode === 'rotary') {
      // Quiet, deep, silky smooth rotary whir (Linea Mini feel)
      this.pumpOsc1.type = 'sine';
      this.pumpOsc2.type = 'sine';
      this.pumpOsc2Gain.gain.setTargetAtTime(0.16, now, 0.04);
      this.pumpFilter.Q.setTargetAtTime(0.8, now, 0.04);
      this.pumpChassisFilter.gain.setTargetAtTime(0.5, now, 0.04);
    } else {
      // Classic 60 Hz vibratory pump hum + mechanical buzz harmonics + chassis resonance
      this.pumpOsc1.type = 'sawtooth';
      this.pumpOsc2.type = 'triangle';
      this.pumpOsc2Gain.gain.setTargetAtTime(0.45, now, 0.04);
      this.pumpFilter.Q.setTargetAtTime(2.6, now, 0.04);
      this.pumpChassisFilter.gain.setTargetAtTime(4.5, now, 0.04);
    }
  }

  /** Switch pump audio character between vibratory ('vibe') and rotary ('rotary') */
  setMachinePumpMode(mode: PumpKind): void {
    this.pumpMode = mode;
    this.applyPumpModeTimbre();
  }

  private clearIdleSuspendTimer(): void {
    if (this.idleSuspendTimer !== null) {
      window.clearTimeout(this.idleSuspendTimer);
      this.idleSuspendTimer = null;
    }
  }

  private hasActiveContinuousLoop(): boolean {
    return this.pumpActive || this.grinderActive || this.extractionAudioActive;
  }

  private ensureRunningForTrigger(): boolean {
    this.unlock();
    if (!this.ctx || !this.masterGain || this.muted || this.backgroundSuspended) {
      return false;
    }
    this.clearIdleSuspendTimer();
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return true;
  }

  private markTail(durationSec: number): void {
    if (!this.ctx) return;
    const end = this.ctx.currentTime + Math.max(0, durationSec);
    if (end > this.tailEndTime) {
      this.tailEndTime = end;
    }
    this.scheduleIdleSuspend();
  }

  private scheduleIdleSuspend(): void {
    this.clearIdleSuspendTimer();
    if (!this.ctx || this.muted || this.backgroundSuspended || this.hasActiveContinuousLoop()) {
      return;
    }
    const graceSec = 0.6;
    const remainingMs = Math.max(0, (this.tailEndTime + graceSec - this.ctx.currentTime) * 1000);
    this.idleSuspendTimer = window.setTimeout(() => {
      this.idleSuspendTimer = null;
      if (!this.ctx || this.ctx.state !== 'running') return;
      if (this.muted || this.backgroundSuspended || this.hasActiveContinuousLoop()) return;
      if (this.ctx.currentTime < this.tailEndTime + graceSec - 0.05) {
        this.scheduleIdleSuspend();
        return;
      }
      void this.ctx.suspend();
    }, Math.ceil(remainingMs) + 25);
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.72, this.ctx.currentTime, 0.03);
      if (muted && this.ctx.state === 'running') {
        this.clearIdleSuspendTimer();
        window.setTimeout(() => {
          if (this.muted && this.ctx && this.ctx.state === 'running') {
            void this.ctx.suspend();
          }
        }, 120);
      } else if (!muted && !this.backgroundSuspended) {
        if (this.hasActiveContinuousLoop() && this.ctx.state === 'suspended') {
          void this.ctx.resume();
        } else {
          this.scheduleIdleSuspend();
        }
      }
    }
  }

  setBackgroundSuspended(suspended: boolean): void {
    this.backgroundSuspended = suspended;
    if (!this.ctx) return;
    if (suspended) {
      this.clearIdleSuspendTimer();
      if (this.ctx.state === 'running') {
        void this.ctx.suspend();
      }
    } else if (!this.muted && this.hasActiveContinuousLoop() && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  /** Crisp detented click when adjusting grind dial */
  playDialClick(): void {
    if (!this.ensureRunningForTrigger() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1600, now);
    osc.frequency.exponentialRampToValueAtTime(420, now + 0.022);
    g.gain.setValueAtTime(0.14, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.025);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.03);
    this.markTail(0.04);
  }

  /** Short granular burr grinder pulse during dosing */
  playDoseTick(): void {
    if (!this.ensureRunningForTrigger() || !this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 950 + Math.random() * 450;
    f.Q.value = 2.2;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.08, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
    src.connect(f);
    f.connect(g);
    g.connect(this.masterGain);
    src.start(now, Math.random() * 1.5, 0.05);
    this.markTail(0.06);
  }

  /** Subtle sandy rustle while swiping WDT needles through grounds */
  playWdtRustle(): void {
    if (!this.ensureRunningForTrigger() || !this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const f = this.ctx.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.value = 3200;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.045, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    src.connect(f);
    f.connect(g);
    g.connect(this.masterGain);
    src.start(now, Math.random() * 1.4, 0.065);
    this.markTail(0.08);
  }

  /** Warm damped thud + calibrated spring click for tamping */
  playTampThud(calibratedClick = false): void {
    if (!this.ensureRunningForTrigger() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(145, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.14);
    g.gain.setValueAtTime(0.45, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.18);

    if (calibratedClick) {
      const clickOsc = this.ctx.createOscillator();
      const cg = this.ctx.createGain();
      clickOsc.type = 'square';
      clickOsc.frequency.setValueAtTime(2200, now + 0.02);
      clickOsc.frequency.exponentialRampToValueAtTime(700, now + 0.045);
      cg.gain.setValueAtTime(0.12, now + 0.02);
      cg.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
      clickOsc.connect(cg);
      cg.connect(this.masterGain);
      clickOsc.start(now + 0.02);
      clickOsc.stop(now + 0.055);
    }
    this.markTail(0.2);
  }

  /** Crisp metallic bayonet lock-in click when portafilter seats into group head */
  playPortafilterLock(): void {
    if (!this.ensureRunningForTrigger() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;

    // Low brass/steel clunk
    const clunk = this.ctx.createOscillator();
    const cg = this.ctx.createGain();
    clunk.type = 'triangle';
    clunk.frequency.setValueAtTime(280, now);
    clunk.frequency.exponentialRampToValueAtTime(95, now + 0.09);
    cg.gain.setValueAtTime(0.32, now);
    cg.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
    clunk.connect(cg);
    cg.connect(this.masterGain);
    clunk.start(now);
    clunk.stop(now + 0.11);

    // High metallic ring/snap 55ms later
    const snap = this.ctx.createOscillator();
    const sg = this.ctx.createGain();
    snap.type = 'sine';
    snap.frequency.setValueAtTime(1950, now + 0.055);
    snap.frequency.exponentialRampToValueAtTime(1280, now + 0.13);
    sg.gain.setValueAtTime(0.16, now + 0.055);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    snap.connect(sg);
    sg.connect(this.masterGain);
    snap.start(now + 0.055);
    snap.stop(now + 0.15);
    this.markTail(0.16);
  }

  /**
   * 3-way solenoid valve stop cue: crisp metallic coil click followed by a ~160ms
   * bandpassed steam/water "pssht" and brief drip-tray splash.
   */
  playSolenoidExhale(): void {
    if (!this.ensureRunningForTrigger() || !this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    // 1. Crisp metallic solenoid coil click
    const click = this.ctx.createOscillator();
    const clickGain = this.ctx.createGain();
    click.type = 'square';
    click.frequency.setValueAtTime(2400, now);
    click.frequency.exponentialRampToValueAtTime(620, now + 0.02);
    clickGain.gain.setValueAtTime(0.14, now);
    clickGain.gain.exponentialRampToValueAtTime(0.001, now + 0.024);
    click.connect(clickGain);
    clickGain.connect(this.masterGain);
    click.start(now);
    click.stop(now + 0.028);

    // 2. ~160ms bandpassed steam/water "pssht" exhaust into drip tray
    const exhaust = this.ctx.createBufferSource();
    exhaust.buffer = this.noiseBuffer;
    const exhaustBp = this.ctx.createBiquadFilter();
    exhaustBp.type = 'bandpass';
    exhaustBp.frequency.setValueAtTime(2600, now + 0.012);
    exhaustBp.frequency.exponentialRampToValueAtTime(1400, now + 0.172);
    exhaustBp.Q.value = 1.4;
    const exhaustGain = this.ctx.createGain();
    exhaustGain.gain.setValueAtTime(0.001, now + 0.01);
    exhaustGain.gain.linearRampToValueAtTime(0.17, now + 0.026);
    exhaustGain.gain.exponentialRampToValueAtTime(0.001, now + 0.175);
    exhaust.connect(exhaustBp);
    exhaustBp.connect(exhaustGain);
    exhaustGain.connect(this.masterGain);
    exhaust.start(now + 0.01, Math.random() * 1.2, 0.18);

    // 3. Brief drip-tray splash tail
    const splash = this.ctx.createBufferSource();
    splash.buffer = this.noiseBuffer;
    const splashBp = this.ctx.createBiquadFilter();
    splashBp.type = 'bandpass';
    splashBp.frequency.setValueAtTime(920, now + 0.055);
    splashBp.Q.value = 2.2;
    const splashGain = this.ctx.createGain();
    splashGain.gain.setValueAtTime(0.001, now + 0.055);
    splashGain.gain.linearRampToValueAtTime(0.07, now + 0.08);
    splashGain.gain.exponentialRampToValueAtTime(0.001, now + 0.23);
    splash.connect(splashBp);
    splashBp.connect(splashGain);
    splashGain.connect(this.masterGain);
    splash.start(now + 0.055, Math.random() * 1.2, 0.19);

    this.markTail(0.28);
  }

  /** Light woody/roasted bean click cascading into plastic/metal hopper */
  playBeanPourTick(): void {
    if (!this.ensureRunningForTrigger() || !this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    // Woody pitched knock
    const osc = this.ctx.createOscillator();
    const og = this.ctx.createGain();
    const baseFreq = 1150 + Math.random() * 780;
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.52, now + 0.022);
    og.gain.setValueAtTime(0.055 + Math.random() * 0.03, now);
    og.gain.exponentialRampToValueAtTime(0.001, now + 0.028);
    osc.connect(og);
    og.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.032);

    // Dry shell rattle against hopper wall
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 2100 + Math.random() * 900;
    bp.Q.value = 2.8;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.045, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.026);
    src.connect(bp);
    bp.connect(ng);
    ng.connect(this.masterGain);
    src.start(now, Math.random() * 1.5, 0.035);

    this.markTail(0.06);
  }

  /** Warm ceramic-on-scale tap when setting down dosing cup or espresso glass */
  playCeramicTap(): void {
    if (!this.ensureRunningForTrigger() || !this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    // Warm ceramic body fundamental
    const body = this.ctx.createOscillator();
    const bg = this.ctx.createGain();
    body.type = 'sine';
    body.frequency.setValueAtTime(340, now);
    body.frequency.exponentialRampToValueAtTime(255, now + 0.085);
    bg.gain.setValueAtTime(0.22, now);
    bg.gain.exponentialRampToValueAtTime(0.001, now + 0.095);
    body.connect(bg);
    bg.connect(this.masterGain);
    body.start(now);
    body.stop(now + 0.11);

    // Porcelain overtone ping
    const ping = this.ctx.createOscillator();
    const pg = this.ctx.createGain();
    ping.type = 'sine';
    ping.frequency.setValueAtTime(1180, now);
    ping.frequency.exponentialRampToValueAtTime(940, now + 0.055);
    pg.gain.setValueAtTime(0.085, now);
    pg.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    ping.connect(pg);
    pg.connect(this.masterGain);
    ping.start(now);
    ping.stop(now + 0.07);

    // Brief damped contact click on rubber scale mat
    const click = this.ctx.createBufferSource();
    click.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1400;
    bp.Q.value = 1.8;
    const cg = this.ctx.createGain();
    cg.gain.setValueAtTime(0.06, now);
    cg.gain.exponentialRampToValueAtTime(0.001, now + 0.02);
    click.connect(bp);
    bp.connect(cg);
    cg.connect(this.masterGain);
    click.start(now, Math.random() * 1.5, 0.025);

    this.markTail(0.14);
  }

  /** Single droplet plink into the glass cup during early extraction */
  private playDripPlink(fillRatio: number): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    // Pitch rises gently as the glass fills
    const clampedFill = Math.min(1.2, Math.max(0, fillRatio));
    const baseFreq = 680 + clampedFill * 380 + (Math.random() - 0.5) * 120;
    osc.type = 'sine';
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.45, now + 0.045);
    g.gain.setValueAtTime(0.09, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.055);
  }

  /** Updates real-time continuous extraction sounds every frame */
  updateExtraction(shot: ShotState, dt: number): void {
    if (!this.ctx || !this.pumpGain || !this.pumpFilter || !this.pumpOsc1 || !this.pumpOsc2) return;

    const audioActive = shot.pumping || shot.streamStage !== 'idle';

    if (!audioActive) {
      if (this.extractionAudioActive || this.pumpActive) {
        const now = this.ctx.currentTime;
        this.pumpGain.gain.setTargetAtTime(0, now, 0.05);
        this.trickleGain?.gain.setTargetAtTime(0, now, 0.05);
        this.channelGain?.gain.setTargetAtTime(0, now, 0.04);
        this.pumpActive = false;
        this.extractionAudioActive = false;
        this.markTail(0.25);
      }
      return;
    }

    if (!this.muted && !this.backgroundSuspended && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    this.clearIdleSuspendTimer();
    this.pumpActive = shot.pumping;
    this.extractionAudioActive = true;

    const now = this.ctx.currentTime;

    // 1. Machine-aware pump hum
    if (this.pumpMode === 'rotary') {
      const targetPumpVol = shot.pumping
        ? 0.095 + Math.min(0.035, shot.pressureBar * 0.0035)
        : 0;
      this.pumpGain.gain.setTargetAtTime(targetPumpVol, now, 0.06);
      const loadPitch = 50 - Math.min(2.5, shot.pressureBar * 0.25);
      this.pumpOsc1.frequency.setTargetAtTime(loadPitch, now, 0.08);
      this.pumpOsc2.frequency.setTargetAtTime(loadPitch * 2, now, 0.08);
      this.pumpFilter.frequency.setTargetAtTime(120 + shot.pressureBar * 8, now, 0.08);
    } else {
      const targetPumpVol = shot.pumping
        ? 0.18 + Math.min(0.08, shot.pressureBar * 0.007)
        : 0;
      this.pumpGain.gain.setTargetAtTime(targetPumpVol, now, 0.06);
      const loadPitch = 62 - Math.min(8, shot.pressureBar * 0.65);
      this.pumpOsc1.frequency.setTargetAtTime(loadPitch, now, 0.08);
      this.pumpOsc2.frequency.setTargetAtTime(loadPitch * 2, now, 0.08);
      this.pumpFilter.frequency.setTargetAtTime(160 + shot.pressureBar * 16, now, 0.08);
    }

    // 2. Drips -> steady trickle with resonant liquid fill-pitch sweep (yieldG / 36)
    if (this.trickleGain && this.trickleFilter) {
      const fillRatio = Math.min(1.25, Math.max(0, shot.yieldGrams / 36));
      if (this.fillResFilter) {
        const resFreq = 520 + fillRatio * 860;
        this.fillResFilter.frequency.setTargetAtTime(resFreq, now, 0.1);
      }

      if (shot.streamStage === 'beads') {
        this.dripTimer -= dt;
        if (this.dripTimer <= 0) {
          this.playDripPlink(fillRatio);
          this.dripTimer = 0.14 + Math.random() * 0.16;
        }
        this.trickleGain.gain.setTargetAtTime(0.012, now, 0.08);
      } else if (shot.streamStage === 'cone' || shot.streamStage === 'stream') {
        const trickleVol = Math.min(0.14, 0.025 + shot.flowRateGps * 0.032);
        this.trickleGain.gain.setTargetAtTime(trickleVol, now, 0.08);
        this.trickleFilter.frequency.setTargetAtTime(1150 + fillRatio * 680, now, 0.1);
      } else {
        this.trickleGain.gain.setTargetAtTime(0, now, 0.06);
      }
    }

    // 3. Channeling hiss & sputter
    if (this.channelGain && this.channelFilter) {
      if (shot.channeling > 0.22 && (shot.streamStage === 'stream' || shot.streamStage === 'cone')) {
        const sputter = 0.55 + 0.45 * Math.sin(now * 38) * Math.cos(now * 17);
        const chanVol = Math.min(0.18, (shot.channeling - 0.18) * 0.24 * sputter);
        this.channelGain.gain.setTargetAtTime(chanVol, now, 0.04);
        this.channelFilter.frequency.setTargetAtTime(2400 + sputter * 1400, now, 0.05);
      } else {
        this.channelGain.gain.setTargetAtTime(0, now, 0.05);
      }
    }
  }

  /** Crisp dry roasted coffee bean clinking into the ceramic dosing cup */
  playBeanClink(): void {
    if (!this.ensureRunningForTrigger() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    const freq = 1450 + Math.random() * 950;
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.55, now + 0.024);
    g.gain.setValueAtTime(0.085, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.028);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.032);
    this.markTail(0.04);
  }

  /** Continuous motorized burr grinder hum + bean crunch while grinding */
  setGrinding(active: boolean): void {
    if (active) {
      if (!this.ensureRunningForTrigger()) {
        this.grinderActive = false;
        return;
      }
    }
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    if (!this.grinderGain && active && this.noiseBuffer) {
      this.grinderGain = this.ctx.createGain();
      this.grinderGain.gain.setValueAtTime(0, now);
      this.grinderGain.connect(this.masterGain);

      // Electric motor burr hum
      this.grinderOsc = this.ctx.createOscillator();
      this.grinderOsc.type = 'sawtooth';
      this.grinderOsc.frequency.setValueAtTime(148, now);
      const motorLp = this.ctx.createBiquadFilter();
      motorLp.type = 'lowpass';
      motorLp.frequency.setValueAtTime(420, now);
      this.grinderOsc.connect(motorLp);
      motorLp.connect(this.grinderGain);
      this.grinderOsc.start();

      // Crunchy roasted-bean fracture noise
      this.grinderNoise = this.ctx.createBufferSource();
      this.grinderNoise.buffer = this.noiseBuffer;
      this.grinderNoise.loop = true;
      const crunchBp = this.ctx.createBiquadFilter();
      crunchBp.type = 'bandpass';
      crunchBp.frequency.setValueAtTime(1650, now);
      crunchBp.Q.setValueAtTime(1.1, now);
      const crunchGain = this.ctx.createGain();
      crunchGain.gain.setValueAtTime(0.55, now);
      this.grinderNoise.connect(crunchBp);
      crunchBp.connect(crunchGain);
      crunchGain.connect(this.grinderGain);
      this.grinderNoise.start();
    }

    this.grinderActive = active;
    if (this.grinderGain) {
      this.grinderGain.gain.setTargetAtTime(active && !this.muted ? 0.16 : 0, now, 0.04);
    }
    if (!active) {
      this.markTail(0.2);
    }
  }

  silenceExtraction(): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    this.pumpGain?.gain.setTargetAtTime(0, now, 0.04);
    this.trickleGain?.gain.setTargetAtTime(0, now, 0.04);
    this.channelGain?.gain.setTargetAtTime(0, now, 0.04);
    this.grinderGain?.gain.setTargetAtTime(0, now, 0.04);
    this.pumpActive = false;
    this.grinderActive = false;
    this.extractionAudioActive = false;
    this.markTail(0.2);
  }
}
