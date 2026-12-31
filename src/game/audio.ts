import { fetchCachedAssetBuffer } from './assetCache';
import type { WeaponId } from './types';

type SoundKey =
  | 'carbine_shot'
  | 'carbine_reload'
  | 'shotgun_shot'
  | 'shotgun_reload'
  | 'marksman_shot'
  | 'marksman_reload'
  | 'weapon_click';

const SOUND_URLS: Record<SoundKey, string> = {
  carbine_shot: '/audio/carbine_shot.mp3',
  carbine_reload: '/audio/carbine_reload.mp3',
  shotgun_shot: '/audio/shotgun_shot.mp3',
  shotgun_reload: '/audio/shotgun_reload.mp3',
  marksman_shot: '/audio/marksman_shot.mp3',
  marksman_reload: '/audio/marksman_reload.mp3',
  weapon_click: '/audio/weapon_click.mp3',
};

const decodedBufferCache = new Map<SoundKey, AudioBuffer>();
let preloadPromise: Promise<void> | null = null;

export class TacticalAudio {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private windGain: GainNode | null = null;
  private muted = false;
  private lastFootstepTime = 0;

  public unlock() {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.buildNoiseBuffer();
      this.startAmbientWind();
      this.preloadSamples();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  private preloadSamples() {
    if (!this.ctx || preloadPromise) return;
    const ctx = this.ctx;
    preloadPromise = Promise.all(
      (Object.keys(SOUND_URLS) as SoundKey[]).map(async (key) => {
        if (decodedBufferCache.has(key)) return;
        try {
          const buf = await fetchCachedAssetBuffer(SOUND_URLS[key]);
          const copy = buf.slice(0);
          const audioBuf = await ctx.decodeAudioData(copy);
          decodedBufferCache.set(key, audioBuf);
        } catch {
          // Graceful fallback to procedural synth if sample fails to decode
        }
      }),
    ).then(() => {});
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

  private playBuffer(
    key: SoundKey,
    volume: number,
    playbackRate = 1,
    lowpassHz?: number,
  ): boolean {
    if (!this.ctx) return false;
    const buffer = decodedBufferCache.get(key);
    if (!buffer) return false;

    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = playbackRate;

    const gain = this.ctx.createGain();
    gain.gain.value = volume;

    if (lowpassHz) {
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = lowpassHz;
      src.connect(filter);
      filter.connect(gain);
    } else {
      src.connect(gain);
    }

    gain.connect(this.ctx.destination);
    src.start();
    return true;
  }

  public playGunshot(weaponId: WeaponId, volumeScale = 1, distance = 0) {
    if (this.muted || !this.ctx) return;
    const atten = distance > 0 ? 1 / (1 + distance * 0.044) : 1;
    const vol = Math.min(1, volumeScale * atten);
    if (vol < 0.03) return;

    const sampleKey: SoundKey =
      weaponId === 'shotgun'
        ? 'shotgun_shot'
        : weaponId === 'marksman'
          ? 'marksman_shot'
          : 'carbine_shot';
    const rate = 0.96 + Math.random() * 0.08;
    const cutoff = distance > 12 ? Math.max(700, 3800 - distance * 55) : undefined;
    const gainMult = weaponId === 'carbine' ? 0.68 : weaponId === 'shotgun' ? 0.78 : 0.82;

    if (this.playBuffer(sampleKey, vol * gainMult, rate, cutoff)) {
      return;
    }

    // Procedural fallback before samples finish decoding
    if (!this.noiseBuffer) return;
    const t = this.ctx.currentTime;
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

  public playReloadSound(weaponId: WeaponId) {
    if (this.muted || !this.ctx) return;
    const key: SoundKey =
      weaponId === 'shotgun'
        ? 'shotgun_reload'
        : weaponId === 'marksman'
          ? 'marksman_reload'
          : 'carbine_reload';
    if (!this.playBuffer(key, 0.48, 0.98 + Math.random() * 0.04)) {
      this.playReloadClick('start');
    }
  }

  public playWeaponSwap() {
    if (this.muted || !this.ctx) return;
    if (!this.playBuffer('weapon_click', 0.36, 1.05 + Math.random() * 0.06)) {
      this.playReloadClick('start');
    }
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
    if (stage === 'end' && this.playBuffer('weapon_click', 0.34, 1.18)) {
      return;
    }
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
    const interval = sprinting ? 0.3 : 0.44;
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

  public playGrenadeThrow() {
    if (this.muted || !this.ctx || !this.noiseBuffer) return;
    const t = this.ctx.currentTime;
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(900, t);
    filter.frequency.exponentialRampToValueAtTime(2200, t + 0.14);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.14, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    noise.start(t);
    noise.stop(t + 0.17);
  }

  public playExplosion(distance = 0) {
    if (this.muted || !this.ctx) return;
    const atten = distance > 0 ? 1 / (1 + distance * 0.03) : 1;
    const vol = Math.min(1, atten);
    if (vol < 0.04) return;
    const t = this.ctx.currentTime;

    if (this.noiseBuffer) {
      const noise = this.ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1400, t);
      filter.frequency.exponentialRampToValueAtTime(110, t + 0.72);
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.55 * vol, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.78);
      noise.connect(filter);
      filter.connect(gain);
      gain.connect(this.ctx.destination);
      noise.start(t);
      noise.stop(t + 0.8);
    }

    const osc = this.ctx.createOscillator();
    const oscGain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(110, t);
    osc.frequency.exponentialRampToValueAtTime(28, t + 0.45);
    oscGain.gain.setValueAtTime(0.5 * vol, t);
    oscGain.gain.exponentialRampToValueAtTime(0.001, t + 0.48);
    osc.connect(oscGain);
    oscGain.connect(this.ctx.destination);
    osc.start(t);
    osc.stop(t + 0.5);
  }

  public playHeal() {
    if (this.muted || !this.ctx) return;
    const t = this.ctx.currentTime;
    const notes = [523.25, 659.25, 880];
    notes.forEach((freq, i) => {
      const osc = this.ctx!.createOscillator();
      const gain = this.ctx!.createGain();
      osc.type = 'sine';
      const st = t + i * 0.065;
      osc.frequency.setValueAtTime(freq, st);
      gain.gain.setValueAtTime(0.001, st);
      gain.gain.linearRampToValueAtTime(0.11, st + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, st + 0.24);
      osc.connect(gain);
      gain.connect(this.ctx!.destination);
      osc.start(st);
      osc.stop(st + 0.25);
    });
  }

  public dispose() {
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
