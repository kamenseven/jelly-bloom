import type { JellyLevel } from '../config/levels';

type AudioContextCtor = typeof AudioContext;

/**
 * All audio is synthesized in the browser with the Web Audio API.
 * No samples or third-party music are used, which keeps the download tiny
 * and the sound design entirely original.
 */
export class AudioManager {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private reverb: ConvolverNode | null = null;
  private reverbSend: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private enabled: boolean;
  private musicTimer: number | null = null;
  private musicWanted = false;
  private lastPlayed: Record<string, number> = {};
  private ambientStep = 0;
  private lastLandAt = 0;

  constructor(enabled: boolean) {
    this.enabled = enabled;
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  async unlock(): Promise<void> {
    if (!this.enabled) return;
    if (!this.ctx) this.createContext();
    if (!this.ctx) return;
    if (this.ctx.state === 'suspended') {
      try {
        await this.ctx.resume();
      } catch {
        // Browser declined until the next gesture — harmless.
      }
    }
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (enabled) {
      void this.unlock();
      this.setMasterLevel(0.9);
      if (this.musicWanted) this.startMusic();
    } else {
      this.setMasterLevel(0);
      this.stopMusic();
    }
  }

  private createContext(): void {
    try {
      const Ctor = (window.AudioContext ?? (window as unknown as { webkitAudioContext: AudioContextCtor }).webkitAudioContext) as AudioContextCtor;
      if (!Ctor) return;
      const ctx = new Ctor({ latencyHint: 'interactive' });
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = this.enabled ? 0.9 : 0;
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -18;
      compressor.knee.value = 22;
      compressor.ratio.value = 5;
      compressor.attack.value = 0.006;
      compressor.release.value = 0.22;

      master.connect(compressor);
      compressor.connect(ctx.destination);
      this.master = master;

      const sfxBus = ctx.createGain();
      sfxBus.gain.value = 0.9;
      sfxBus.connect(master);
      this.sfxBus = sfxBus;

      const musicBus = ctx.createGain();
      musicBus.gain.value = 0.0;
      musicBus.connect(master);
      this.musicBus = musicBus;

      const reverb = ctx.createConvolver();
      reverb.buffer = this.makeImpulse(ctx, 1.6, 2.6);
      const reverbSend = ctx.createGain();
      reverbSend.gain.value = 0.16;
      reverbSend.connect(reverb);
      reverb.connect(master);
      this.reverb = reverb;
      this.reverbSend = reverbSend;

      this.noiseBuffer = this.makeNoise(ctx, 1.0);
    } catch {
      this.ctx = null;
    }
  }

  private makeImpulse(ctx: AudioContext, seconds: number, decay: number): AudioBuffer {
    const rate = ctx.sampleRate;
    const length = Math.floor(rate * seconds);
    const buffer = ctx.createBuffer(2, length, rate);
    for (let channel = 0; channel < 2; channel++) {
      const data = buffer.getChannelData(channel);
      for (let i = 0; i < length; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, decay);
      }
    }
    return buffer;
  }

  private makeNoise(ctx: AudioContext, seconds: number): AudioBuffer {
    const rate = ctx.sampleRate;
    const length = Math.floor(rate * seconds);
    const buffer = ctx.createBuffer(1, length, rate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    return buffer;
  }

  private setMasterLevel(level: number): void {
    if (!this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setTargetAtTime(level, now, 0.06);
  }

  private canPlay(): boolean {
    return Boolean(this.enabled && this.ctx && this.sfxBus && this.ctx.state === 'running');
  }

  private throttle(key: string, ms: number): boolean {
    const now = performance.now();
    if ((this.lastPlayed[key] ?? 0) + ms > now) return false;
    this.lastPlayed[key] = now;
    return true;
  }

  private tone(
    frequency: number,
    duration: number,
    options: {
      type?: OscillatorType;
      gain?: number;
      attack?: number;
      endFrequency?: number;
      delay?: number;
      pan?: number;
      wet?: number;
    } = {},
  ): void {
    if (!this.ctx || !this.sfxBus) return;
    const ctx = this.ctx;
    const start = ctx.currentTime + (options.delay ?? 0);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const panner = ctx.createStereoPanner();
    osc.type = options.type ?? 'sine';
    osc.frequency.setValueAtTime(Math.max(20, frequency), start);
    if (options.endFrequency) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, options.endFrequency), start + duration);
    }
    const peak = options.gain ?? 0.1;
    const attack = options.attack ?? 0.008;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), start + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    panner.pan.value = options.pan ?? 0;
    osc.connect(gain);
    gain.connect(panner);
    panner.connect(this.sfxBus);
    if (options.wet && this.reverbSend) {
      const send = ctx.createGain();
      send.gain.value = options.wet;
      panner.connect(send);
      send.connect(this.reverbSend);
    }
    osc.start(start);
    osc.stop(start + duration + 0.05);
    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
      panner.disconnect();
    };
  }

  private noise(
    duration: number,
    options: {
      gain?: number;
      filterType?: BiquadFilterType;
      frequency?: number;
      endFrequency?: number;
      q?: number;
      delay?: number;
      pan?: number;
      wet?: number;
    } = {},
  ): void {
    if (!this.ctx || !this.sfxBus || !this.noiseBuffer) return;
    const ctx = this.ctx;
    const start = ctx.currentTime + (options.delay ?? 0);
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = options.filterType ?? 'bandpass';
    filter.frequency.setValueAtTime(options.frequency ?? 1000, start);
    if (options.endFrequency) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(40, options.endFrequency), start + duration);
    }
    filter.Q.value = options.q ?? 0.8;
    const gain = ctx.createGain();
    const peak = options.gain ?? 0.06;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(peak, start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    const panner = ctx.createStereoPanner();
    panner.pan.value = options.pan ?? 0;
    src.connect(filter);
    filter.connect(gain);
    gain.connect(panner);
    panner.connect(this.sfxBus);
    if (options.wet && this.reverbSend) {
      const send = ctx.createGain();
      send.gain.value = options.wet;
      panner.connect(send);
      send.connect(this.reverbSend);
    }
    src.start(start);
    src.stop(start + duration + 0.05);
    src.onended = () => {
      src.disconnect();
      filter.disconnect();
      gain.disconnect();
      panner.disconnect();
    };
  }

  uiTap(): void {
    if (!this.canPlay()) return;
    this.tone(620, 0.09, { type: 'sine', gain: 0.06, endFrequency: 880, attack: 0.005 });
    this.noise(0.05, { gain: 0.012, filterType: 'highpass', frequency: 2600 });
  }

  drop(): void {
    if (!this.canPlay() || !this.throttle('drop', 90)) return;
    this.noise(0.16, { gain: 0.055, filterType: 'bandpass', frequency: 2400, endFrequency: 500, q: 0.9 });
    this.tone(500, 0.18, { type: 'sine', gain: 0.05, endFrequency: 210, attack: 0.01, wet: 0.1 });
  }

  land(strength: number, level: JellyLevel): void {
    if (!this.canPlay()) return;
    const now = performance.now();
    if (now - this.lastLandAt < 55) return;
    this.lastLandAt = now;
    const scale = Math.min(1.2, Math.max(0.25, strength / 6));
    const sizeFactor = Math.max(0.65, 1.2 - Math.log2(level.value) * 0.045);
    this.tone(190 * sizeFactor, 0.14, {
      type: 'sine',
      gain: 0.085 * scale,
      endFrequency: 82 * sizeFactor,
      attack: 0.004,
      wet: 0.08,
    });
    this.noise(0.08, { gain: 0.015 * scale, filterType: 'lowpass', frequency: 700, endFrequency: 220 });
    // A tiny candy tick gives the touchdown a crisp edge.
    if (scale > 0.45) {
      this.tone(1200 * sizeFactor, 0.06, { type: 'triangle', gain: 0.02, endFrequency: 680, attack: 0.002 });
    }
  }

  merge(level: JellyLevel, chain: number): void {
    if (!this.canPlay() || !this.throttle('merge', 45)) return;
    const tier = Math.log2(level.value);
    const pitch = 330 * Math.pow(1.075, tier) * (1 + Math.min(chain, 7) * 0.055);
    const bodyFreq = pitch * 0.5;

    // Juicy bubble pluck.
    this.tone(bodyFreq, 0.24, {
      type: 'sine',
      gain: 0.15,
      endFrequency: bodyFreq * 1.5,
      attack: 0.004,
      wet: 0.22,
    });
    this.tone(bodyFreq * 2, 0.16, {
      type: 'triangle',
      gain: 0.06,
      endFrequency: bodyFreq * 2.51,
      attack: 0.003,
      wet: 0.18,
    });
    // Wet, sticky glob.
    this.noise(0.16, {
      gain: 0.045,
      filterType: 'bandpass',
      frequency: 900 + tier * 90,
      endFrequency: 380,
      q: 1.2,
      wet: 0.18,
    });

    // A bright glass chime, with extra notes for longer chains.
    const notes = [1, 1.25, 1.5, 2];
    const noteCount = chain >= 4 ? 3 : chain >= 2 ? 2 : 1;
    for (let i = 0; i < noteCount; i++) {
      this.tone(pitch * notes[i % notes.length], 0.5, {
        type: 'sine',
        gain: 0.052 / (i + 1),
        attack: 0.01,
        delay: i * 0.055,
        pan: (i % 2 ? 0.15 : -0.12),
        wet: 0.32,
      });
    }
  }

  warning(): void {
    if (!this.canPlay() || !this.throttle('warning', 2600)) return;
    this.tone(660, 0.18, { type: 'triangle', gain: 0.05, endFrequency: 620, wet: 0.25 });
    this.tone(880, 0.24, { type: 'sine', gain: 0.035, delay: 0.12, wet: 0.3 });
  }

  toolShake(): void {
    if (!this.canPlay()) return;
    this.noise(0.35, { gain: 0.06, filterType: 'bandpass', frequency: 360, endFrequency: 900, q: 0.7, wet: 0.2 });
    for (let i = 0; i < 4; i++) {
      this.tone(220 + i * 90, 0.1, { type: 'sine', gain: 0.03, delay: i * 0.035, pan: i % 2 ? 0.2 : -0.2 });
    }
  }

  toolSwap(): void {
    if (!this.canPlay()) return;
    this.tone(420, 0.18, { type: 'sine', gain: 0.07, endFrequency: 760, wet: 0.15 });
    this.tone(760, 0.16, { type: 'triangle', gain: 0.03, delay: 0.06, endFrequency: 1120 });
  }

  startGame(): void {
    this.musicWanted = true;
    if (!this.canPlay()) return;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, i) => {
      this.tone(freq, 0.65, {
        type: i === 3 ? 'sine' : 'triangle',
        gain: 0.055,
        delay: 0.09 + i * 0.075,
        attack: 0.015,
        wet: 0.4,
        pan: (i - 1.5) * 0.1,
      });
    });
    this.startMusic();
  }

  gameOver(): void {
    if (!this.canPlay()) return;
    this.musicWanted = false;
    this.stopMusic();
    const notes = [659.25, 587.33, 523.25, 392];
    notes.forEach((freq, i) => {
      this.tone(freq, 0.7, {
        type: 'triangle',
        gain: 0.065,
        delay: i * 0.16,
        attack: 0.01,
        wet: 0.45,
      });
    });
    this.noise(0.8, { gain: 0.025, filterType: 'lowpass', frequency: 1400, endFrequency: 240, wet: 0.3 });
  }

  newRecord(): void {
    if (!this.canPlay()) return;
    const notes = [783.99, 987.77, 1174.66, 1567.98];
    notes.forEach((freq, i) => {
      this.tone(freq, 0.8, {
        type: 'sine',
        gain: 0.05,
        delay: 0.22 + i * 0.08,
        wet: 0.45,
      });
    });
  }

  startMusic(): void {
    this.musicWanted = true;
    if (!this.enabled || !this.ctx || !this.musicBus) return;
    if (this.musicTimer !== null) return;
    const musicBus = this.musicBus;
    const now = this.ctx.currentTime;
    musicBus.gain.cancelScheduledValues(now);
    musicBus.gain.setTargetAtTime(0.16, now, 0.6);
    this.ambientStep = 0;
    this.scheduleMusicBar();
    this.musicTimer = window.setInterval(() => this.scheduleMusicBar(), 8200);
  }

  stopMusic(): void {
    if (this.musicTimer !== null) {
      window.clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
    if (this.ctx && this.musicBus) {
      const now = this.ctx.currentTime;
      this.musicBus.gain.cancelScheduledValues(now);
      this.musicBus.gain.setTargetAtTime(0.0, now, 0.3);
    }
  }

  private scheduleMusicBar(): void {
    if (!this.enabled || !this.ctx || !this.musicBus) return;
    if (this.ctx.state !== 'running') return;
    const ctx = this.ctx;
    const bus = this.musicBus;
    const start = ctx.currentTime + 0.05;
    const chords = [
      [261.63, 329.63, 392.0, 493.88],
      [246.94, 293.66, 369.99, 440.0],
      [220.0, 261.63, 329.63, 392.0],
      [196.0, 246.94, 293.66, 349.23],
    ];
    const chord = chords[this.ambientStep % chords.length];
    this.ambientStep++;

    for (let i = 0; i < chord.length; i++) {
      const frequency = chord[i];
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      const pan = ctx.createStereoPanner();
      osc.type = i === 0 ? 'sine' : 'triangle';
      osc.frequency.value = frequency;
      osc.detune.value = (i - 1.5) * 4 + (Math.random() - 0.5) * 3;
      filter.type = 'lowpass';
      filter.frequency.value = 700 + Math.random() * 200;
      filter.Q.value = 0.3;
      const volume = 0.024 / (1 + i * 0.25);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(volume, start + 2.2);
      gain.gain.linearRampToValueAtTime(0.0001, start + 8.0);
      pan.pan.value = (i - 1.5) * 0.18;
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(pan);
      pan.connect(bus);
      osc.start(start);
      osc.stop(start + 8.1);
      osc.onended = () => {
        osc.disconnect();
        filter.disconnect();
        gain.disconnect();
        pan.disconnect();
      };
    }

    // Very sparse music-box sparkles.
    const sparkleCount = 2;
    const scale = [523.25, 659.25, 783.99, 1046.5, 1174.66];
    for (let i = 0; i < sparkleCount; i++) {
      if (Math.random() > 0.72) continue;
      const note = scale[Math.floor(Math.random() * scale.length)];
      const at = start + 1.5 + Math.random() * 4.8;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const pan = ctx.createStereoPanner();
      osc.type = 'sine';
      osc.frequency.value = note;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.012, at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 1.8);
      pan.pan.value = Math.random() * 1.2 - 0.6;
      osc.connect(gain);
      gain.connect(pan);
      pan.connect(bus);
      if (this.reverbSend) {
        const send = ctx.createGain();
        send.gain.value = 0.3;
        pan.connect(send);
        send.connect(this.reverbSend);
      }
      osc.start(at);
      osc.stop(at + 1.9);
      osc.onended = () => {
        osc.disconnect();
        gain.disconnect();
        pan.disconnect();
      };
    }
  }

  pause(): void {
    this.stopMusic();
    if (this.ctx?.state === 'running') {
      void this.ctx.suspend().catch(() => undefined);
    }
  }

  resume(): void {
    if (!this.enabled) return;
    void this.unlock().then(() => {
      if (this.musicWanted) this.startMusic();
    });
  }

  suspendForVisibility(): void {
    this.stopMusic();
    if (this.ctx?.state === 'running') {
      void this.ctx.suspend().catch(() => undefined);
    }
  }

  resumeFromVisibility(): void {
    if (!this.enabled || !this.ctx) return;
    void this.unlock().then(() => {
      if (this.musicWanted) this.startMusic();
    });
  }

  dispose(): void {
    this.stopMusic();
    if (this.ctx) {
      void this.ctx.close().catch(() => undefined);
      this.ctx = null;
    }
    this.master = null;
    this.sfxBus = null;
    this.musicBus = null;
    this.reverb = null;
    this.reverbSend = null;
    this.noiseBuffer = null;
  }
}
