import type { ShotState } from '../sim/extraction';

/**
 * 100% procedural Web Audio soundscape for Dialed.
 * Generates pump hum, portafilter lock-in click, tamp thud, grinder burst,
 * WDT rustle, drips-to-trickle, and channeling hiss/sputter with zero external audio files.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  // Continuous extraction nodes
  private pumpOsc1: OscillatorNode | null = null;
  private pumpOsc2: OscillatorNode | null = null;
  private pumpFilter: BiquadFilterNode | null = null;
  private pumpGain: GainNode | null = null;

  private trickleGain: GainNode | null = null;
  private trickleFilter: BiquadFilterNode | null = null;

  private channelGain: GainNode | null = null;
  private channelFilter: BiquadFilterNode | null = null;

  private dripTimer = 0;
  private muted = false;

  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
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
  }

  private initContinuousNodes(ctx: AudioContext, master: GainNode, buf: AudioBuffer): void {
    // 1. Vibratory espresso pump hum (60Hz fundamental + 120Hz saw harmonic through lowpass)
    const pumpGain = ctx.createGain();
    pumpGain.gain.value = 0;

    const pumpFilter = ctx.createBiquadFilter();
    pumpFilter.type = 'lowpass';
    pumpFilter.frequency.value = 210;
    pumpFilter.Q.value = 2.4;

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
    pumpFilter.connect(pumpGain);
    pumpGain.connect(master);

    osc1.start();
    osc2.start();

    this.pumpOsc1 = osc1;
    this.pumpOsc2 = osc2;
    this.pumpFilter = pumpFilter;
    this.pumpGain = pumpGain;

    // 2. Steady velvety espresso trickle into glass cup
    const trickleSrc = ctx.createBufferSource();
    trickleSrc.buffer = buf;
    trickleSrc.loop = true;

    const trickleFilter = ctx.createBiquadFilter();
    trickleFilter.type = 'bandpass';
    trickleFilter.frequency.value = 1450;
    trickleFilter.Q.value = 1.6;

    const trickleGain = ctx.createGain();
    trickleGain.gain.value = 0;

    trickleSrc.connect(trickleFilter);
    trickleFilter.connect(trickleGain);
    trickleGain.connect(master);
    trickleSrc.start();

    this.trickleFilter = trickleFilter;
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

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.72, this.ctx.currentTime, 0.03);
      if (muted && this.ctx.state === 'running') {
        window.setTimeout(() => {
          if (this.muted && this.ctx && this.ctx.state === 'running') {
            void this.ctx.suspend();
          }
        }, 120);
      } else if (!muted && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
    }
  }

  setBackgroundSuspended(suspended: boolean): void {
    if (!this.ctx) return;
    if (suspended && this.ctx.state === 'running') {
      void this.ctx.suspend();
    } else if (!suspended && !this.muted && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  /** Crisp detented click when adjusting grind dial */
  playDialClick(): void {
    this.unlock();
    if (!this.ctx || !this.masterGain || this.muted) return;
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
  }

  /** Short granular burr grinder pulse during dosing */
  playDoseTick(): void {
    this.unlock();
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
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
  }

  /** Subtle sandy rustle while swiping WDT needles through grounds */
  playWdtRustle(): void {
    this.unlock();
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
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
  }

  /** Warm damped thud + calibrated spring click for tamping */
  playTampThud(calibratedClick = false): void {
    this.unlock();
    if (!this.ctx || !this.masterGain || this.muted) return;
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
  }

  /** Crisp metallic bayonet lock-in click when portafilter seats into group head */
  playPortafilterLock(): void {
    this.unlock();
    if (!this.ctx || !this.masterGain || this.muted) return;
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
  }

  /** Single droplet plink into the glass cup during early extraction */
  private playDripPlink(fillFrac: number): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    // Pitch rises gently as the glass fills
    const baseFreq = 680 + fillFrac * 340 + (Math.random() - 0.5) * 120;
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
    const now = this.ctx.currentTime;

    // 1. Pump hum: loads down in pitch slightly as pressure rises
    const targetPumpVol = shot.pumping ? 0.18 + Math.min(0.08, shot.pressureBar * 0.007) : 0;
    this.pumpGain.gain.setTargetAtTime(targetPumpVol, now, 0.06);
    const loadPitch = 62 - Math.min(8, shot.pressureBar * 0.65);
    this.pumpOsc1.frequency.setTargetAtTime(loadPitch, now, 0.08);
    this.pumpOsc2.frequency.setTargetAtTime(loadPitch * 2, now, 0.08);
    this.pumpFilter.frequency.setTargetAtTime(160 + shot.pressureBar * 16, now, 0.08);

    // 2. Drips -> steady trickle
    if (this.trickleGain && this.trickleFilter) {
      const fillFrac = Math.min(1, shot.yieldGrams / 45);
      if (shot.streamStage === 'beads') {
        this.dripTimer -= dt;
        if (this.dripTimer <= 0) {
          this.playDripPlink(fillFrac);
          this.dripTimer = 0.14 + Math.random() * 0.16;
        }
        this.trickleGain.gain.setTargetAtTime(0.012, now, 0.08);
      } else if (shot.streamStage === 'cone' || shot.streamStage === 'stream') {
        const trickleVol = Math.min(0.14, 0.025 + shot.flowRateGps * 0.032);
        this.trickleGain.gain.setTargetAtTime(trickleVol, now, 0.08);
        this.trickleFilter.frequency.setTargetAtTime(1150 + fillFrac * 620, now, 0.1);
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

  private grinderOsc: OscillatorNode | null = null;
  private grinderNoise: AudioBufferSourceNode | null = null;
  private grinderGain: GainNode | null = null;

  /** Crisp dry roasted coffee bean clinking into the ceramic dosing cup */
  playBeanClink(): void {
    this.unlock();
    if (!this.ctx || !this.masterGain || this.muted) return;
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
  }

  /** Continuous motorized burr grinder hum + bean crunch while grinding */
  setGrinding(active: boolean): void {
    if (active) this.unlock();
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
    if (this.grinderGain) {
      this.grinderGain.gain.setTargetAtTime(active && !this.muted ? 0.16 : 0, now, 0.04);
    }
  }

  silenceExtraction(): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    this.pumpGain?.gain.setTargetAtTime(0, now, 0.04);
    this.trickleGain?.gain.setTargetAtTime(0, now, 0.04);
    this.channelGain?.gain.setTargetAtTime(0, now, 0.04);
    this.grinderGain?.gain.setTargetAtTime(0, now, 0.04);
  }
}
