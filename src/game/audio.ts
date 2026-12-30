import type { WeaponId } from './types';

export class TacticalAudio {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private windGain: GainNode | null = null;
  private muted = false;
  private lastFootstepTime = 0;

  public unlock() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.buildNoiseBuffer();
      this.startAmbientWind();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean) {
    this.muted = muted;
    if (this.windGain && this.ctx) {
      this.windGain.gain.setTargetAtTime(muted ? 0 : 0.025, this.ctx.currentTime, 0.08);
    }
  }

  public toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  private buildNoiseBuffer() {
    if (!this.ctx) return;
    const sampleRate = this.ctx.sampleRate;
    const len = sampleRate * 1.5;
    const buf = this.ctx.createBuffer(1, len, sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = buf;
  }

  private startAmbientWind() {
    if (!this.ctx || !this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 340;
    filter.Q.value = 0.65;

    const gain = this.ctx.createGain();
    gain.gain.value = this.muted ? 0 : 0.022;
    this.windGain = gain;

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    src.start();
  }

  public playGunshot(weaponId: WeaponId, volumeScale = 1, distance = 0) {
    if (this.muted || !this.ctx || !this.noiseBuffer) return;
    const t = this.ctx.currentTime;
    const atten = distance > 0 ? 1 / (1 + distance * 0.048) : 1;
    const vol = Math.min(1, volumeScale * atten);
    if (vol < 0.03) return;

    // Noise transient crack
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    if (weaponId === 'shotgun') {
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(distance > 18 ? 1400 : 2800, t);
      filter.frequency.exponentialRampToValueAtTime(220, t + 0.24);
      gain.gain.setValueAtTime(0.42 * vol, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
    } else if (weaponId === 'marksman') {
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(distance > 25 ? 1100 : 2000, t);
      filter.Q.value = 0.45;
      gain.gain.setValueAtTime(0.4 * vol, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.34);
    } else {
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(distance > 22 ? 1200 : 2400, t);
      filter.Q.value = 0.6;
      gain.gain.setValueAtTime(0.28 * vol, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
    }

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    noise.start(t);
    noise.stop(t + 0.36);

    // Sub-punch body thump
    const osc = this.ctx.createOscillator();
    const oscGain = this.ctx.createGain();
    osc.type = 'triangle';
    if (weaponId === 'shotgun') {
      osc.frequency.setValueAtTime(145, t);
      osc.frequency.exponentialRampToValueAtTime(36, t + 0.18);
      oscGain.gain.setValueAtTime(0.38 * vol, t);
      oscGain.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
    } else if (weaponId === 'marksman') {
      osc.frequency.setValueAtTime(180, t);
      osc.frequency.exponentialRampToValueAtTime(42, t + 0.22);
      oscGain.gain.setValueAtTime(0.32 * vol, t);
      oscGain.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
    } else {
      osc.frequency.setValueAtTime(210 + (Math.random() - 0.5) * 20, t);
      osc.frequency.exponentialRampToValueAtTime(52, t + 0.085);
      oscGain.gain.setValueAtTime(0.2 * vol, t);
      oscGain.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
    }
    osc.connect(oscGain);
    oscGain.connect(this.ctx.destination);
    osc.start(t);
    osc.stop(t + 0.25);
  }

  public playHitMarker(headshot: boolean, kill: boolean) {
    if (this.muted || !this.ctx) return;
    const t = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    if (headshot) {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1680, t);
      osc.frequency.exponentialRampToValueAtTime(2420, t + 0.055);
      gain.gain.setValueAtTime(0.16, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
    } else {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(620, t);
      osc.frequency.exponentialRampToValueAtTime(240, t + 0.05);
      gain.gain.setValueAtTime(0.12, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
    }
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(t);
    osc.stop(t + 0.14);

    if (kill) {
      const kOsc = this.ctx.createOscillator();
      const kGain = this.ctx.createGain();
      kOsc.type = 'sine';
      kOsc.frequency.setValueAtTime(880, t + 0.04);
      kOsc.frequency.setValueAtTime(1174, t + 0.1);
      kGain.gain.setValueAtTime(0.001, t);
      kGain.gain.linearRampToValueAtTime(0.11, t + 0.05);
      kGain.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
      kOsc.connect(kGain);
      kGain.connect(this.ctx.destination);
      kOsc.start(t + 0.04);
      kOsc.stop(t + 0.25);
    }
  }

  public playReloadClick(stage: 'start' | 'end') {
    if (this.muted || !this.ctx) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'square';
    if (stage === 'start') {
      osc.frequency.setValueAtTime(340, t);
      osc.frequency.exponentialRampToValueAtTime(180, t + 0.05);
    } else {
      osc.frequency.setValueAtTime(280, t);
      osc.frequency.exponentialRampToValueAtTime(520, t + 0.045);
    }
    gain.gain.setValueAtTime(0.06, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.065);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(t);
    osc.stop(t + 0.07);
  }

  public playFootstep(sprinting: boolean) {
    if (this.muted || !this.ctx || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const interval = sprinting ? 0.31 : 0.44;
    if (now - this.lastFootstepTime < interval) return;
    this.lastFootstepTime = now;

    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 380 + Math.random() * 140;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(sprinting ? 0.065 : 0.038, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    noise.start(now);
    noise.stop(now + 0.09);
  }

  public playDamageTaken() {
    if (this.muted || !this.ctx) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(140, t);
    osc.frequency.exponentialRampToValueAtTime(55, t + 0.14);
    gain.gain.setValueAtTime(0.14, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(t);
    osc.stop(t + 0.17);
  }

  public playOrderChime() {
    if (this.muted || !this.ctx) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, t);
    osc.frequency.setValueAtTime(880, t + 0.06);
    gain.gain.setValueAtTime(0.07, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(t);
    osc.stop(t + 0.19);
  }

  public playRoundEnd(victory: boolean) {
    if (this.muted || !this.ctx) return;
    const t = this.ctx.currentTime;
    const notes = victory ? [523.25, 659.25, 783.99] : [392.0, 329.63, 261.63];
    notes.forEach((freq, i) => {
      const osc = this.ctx!.createOscillator();
      const gain = this.ctx!.createGain();
      osc.type = 'triangle';
      const st = t + i * 0.11;
      osc.frequency.setValueAtTime(freq, st);
      gain.gain.setValueAtTime(0.001, st);
      gain.gain.linearRampToValueAtTime(0.11, st + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, st + 0.42);
      osc.connect(gain);
      gain.connect(this.ctx!.destination);
      osc.start(st);
      osc.stop(st + 0.45);
    });
  }

  public dispose() {
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
