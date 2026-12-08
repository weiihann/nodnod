import type { ConsensusEvent } from '../chains/ethereum-glamsterdam/engine.ts';
import type { ProtocolEvent } from '../core/protocol.ts';

interface VoiceSpec {
  readonly frequency: number;
  readonly endFrequency?: number;
  readonly type: OscillatorType;
  readonly gain: number;
  readonly attackSec: number;
  readonly decaySec: number;
  readonly delaySec?: number;
  readonly filterHz?: number;
  readonly filterQ?: number;
  readonly detuneCents?: number;
}

type AudioContextConstructor = new () => AudioContext;

const MAX_VOICES = 12;
const VINYL_LOWPASS_HZ = 3400;
const VINYL_LOWPASS_Q = 0.55;
const COMPRESSOR_THRESHOLD_DB = -18;
const COMPRESSOR_RATIO = 4;
const MASTER_GAIN = 0.68;

const PENTATONIC_HZ: readonly number[] = [
  261.63,
  293.66,
  329.63,
  392.0,
  440.0,
  523.25,
  587.33,
  659.25,
  783.99,
  880.0,
  1046.5,
] as const;

const MAJ9_HARP_HZ: readonly number[] = [
  261.63,
  329.63,
  392.0,
  493.88,
  587.33,
  783.99,
] as const;

const RATE_LIMIT_MS: Readonly<Record<string, number>> = {
  BID_ACCEPTED: 110,
  BLOCK_PROPOSED: 180,
  PROPOSER_REORG_TRIGGERED: 260,
  ATTESTATION_QUORUM: 220,
  PAYLOAD_REVEALED: 180,
  PTC_VERDICT: 180,
  SLOT_MISSED: 240,
  EPOCH_TRANSITION: 420,
  PROTOCOL_PROPOSAL: 180,
  PROTOCOL_QUORUM: 200,
  PROTOCOL_FINALIZED: 260,
  PROTOCOL_TIMEOUT: 240,
  PROTOCOL_FAULT: 240,
  chirp: 90,
  hop: 75,
  reed: 65,
  tick: 45,
};

function nowMs(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

function resolveAudioContextCtor(): AudioContextConstructor | null {
  if (typeof globalThis === 'undefined') {
    return null;
  }
  const scope: unknown = globalThis;
  if (typeof scope !== 'object' || scope === null) {
    return null;
  }
  if ('AudioContext' in scope) {
    const candidate = (scope as { readonly AudioContext: unknown }).AudioContext;
    if (typeof candidate === 'function') {
      return candidate as AudioContextConstructor;
    }
  }
  if ('webkitAudioContext' in scope) {
    const candidate = (scope as { readonly webkitAudioContext: unknown })
      .webkitAudioContext;
    if (typeof candidate === 'function') {
      return candidate as AudioContextConstructor;
    }
  }
  return null;
}

export class SoundEngine {
  private sfxEnabled = false;
  private audioEnabled = false;
  private context: AudioContext | null = null;
  private busInput: AudioNode | null = null;
  private activeVoices = 0;
  private readonly lastPlayedMs = new Map<string, number>();

  public setSfxEnabled(enabled: boolean): void {
    this.sfxEnabled = enabled;
    if (enabled) {
      this.ensureContext();
    }
  }

  public setAudioEnabled(enabled: boolean): void {
    this.audioEnabled = enabled;
    if (enabled) {
      this.ensureContext();
    }
  }

  public isSfxEnabled(): boolean {
    return this.sfxEnabled;
  }

  public isAudioEnabled(): boolean {
    return this.audioEnabled;
  }

  public unlock(): void {
    if (this.sfxEnabled || this.audioEnabled) {
      this.ensureContext();
    }
  }

  public dispose(): void {
    if (this.context !== null) {
      const ctx = this.context;
      this.context = null;
      this.busInput = null;
      this.activeVoices = 0;
      void ctx.close().catch(() => {});
    }
  }

  public playEvent(event: ConsensusEvent): void {
    switch (event.kind) {
      case 'BID_ACCEPTED': {
        if (!this.audioEnabled || !this.allowRate('BID_ACCEPTED')) {
          return;
        }
        const scaled = Math.min(
          PENTATONIC_HZ.length - 1,
          Math.max(0, Math.floor(event.valueEth * 22)),
        );
        const freq = PENTATONIC_HZ[scaled] ?? 392.0;
        this.playRhodesPluck(freq, 0.12);
        return;
      }

      case 'BLOCK_PROPOSED': {
        if (!this.sfxEnabled || !this.allowRate('BLOCK_PROPOSED')) {
          return;
        }
        const root = event.isReorg ? 349.23 : 392.0;
        this.spawnVoice({
          frequency: root,
          type: 'triangle',
          gain: 0.16,
          attackSec: 0.006,
          decaySec: 0.24,
          filterHz: 2400,
        });
        this.spawnVoice({
          frequency: event.proposerBoostApplied ? root * 1.5 : root * 1.25,
          type: 'sine',
          gain: 0.13,
          attackSec: 0.008,
          decaySec: 0.34,
          delaySec: 0.048,
        });
        return;
      }

      case 'PROPOSER_REORG_TRIGGERED': {
        if (!this.sfxEnabled || !this.allowRate('PROPOSER_REORG_TRIGGERED')) {
          return;
        }
        this.spawnVoice({
          frequency: 520,
          endFrequency: 210,
          type: 'sawtooth',
          gain: 0.11,
          attackSec: 0.01,
          decaySec: 0.22,
          filterHz: 1100,
          filterQ: 2.2,
        });
        this.spawnVoice({
          frequency: 240,
          endFrequency: 440,
          type: 'triangle',
          gain: 0.12,
          attackSec: 0.015,
          decaySec: 0.26,
          delaySec: 0.14,
          filterHz: 1800,
        });
        return;
      }

      case 'ATTESTATION_QUORUM': {
        if (!this.audioEnabled || !this.allowRate('ATTESTATION_QUORUM')) {
          return;
        }
        const notes: readonly number[] = event.builderPaymentQuorumReached
          ? [392.0, 440.0, 523.25, 659.25]
          : [329.63, 392.0, 440.0];
        for (let i = 0; i < notes.length; i += 1) {
          const hz = notes[i] ?? 392.0;
          this.spawnVoice({
            frequency: hz,
            type: 'sine',
            gain: 0.085,
            attackSec: 0.004,
            decaySec: 0.19,
            delaySec: i * 0.042,
            filterHz: 2600,
          });
        }
        return;
      }

      case 'PAYLOAD_REVEALED': {
        if (!this.audioEnabled || !this.allowRate('PAYLOAD_REVEALED')) {
          return;
        }
        const chord: readonly number[] = event.fullDa
          ? [523.25, 659.25, 783.99]
          : [440.0, 523.25, 622.25];
        for (let i = 0; i < chord.length; i += 1) {
          const hz = chord[i] ?? 523.25;
          this.spawnVoice({
            frequency: hz,
            type: 'triangle',
            gain: 0.08,
            attackSec: 0.012,
            decaySec: 0.36,
            delaySec: i * 0.035,
            filterHz: 2900,
          });
        }
        return;
      }

      case 'PTC_VERDICT': {
        if (!this.sfxEnabled || !this.allowRate('PTC_VERDICT')) {
          return;
        }
        if (event.verdict === 'FULL') {
          this.spawnVoice({
            frequency: 659.25,
            type: 'sine',
            gain: 0.14,
            attackSec: 0.005,
            decaySec: 0.42,
          });
          this.spawnVoice({
            frequency: 987.77,
            type: 'triangle',
            gain: 0.09,
            attackSec: 0.006,
            decaySec: 0.48,
            delaySec: 0.05,
          });
          this.spawnVoice({
            frequency: 1318.51,
            type: 'sine',
            gain: 0.06,
            attackSec: 0.008,
            decaySec: 0.52,
            delaySec: 0.095,
          });
        } else {
          this.spawnVoice({
            frequency: 270,
            endFrequency: 185,
            type: 'triangle',
            gain: 0.18,
            attackSec: 0.003,
            decaySec: 0.11,
            filterHz: 1150,
            filterQ: 2.5,
          });
          this.spawnVoice({
            frequency: 215,
            endFrequency: 145,
            type: 'triangle',
            gain: 0.15,
            attackSec: 0.003,
            decaySec: 0.14,
            delaySec: 0.09,
            filterHz: 950,
            filterQ: 2.2,
          });
        }
        return;
      }

      case 'SLOT_MISSED': {
        if (!this.sfxEnabled || !this.allowRate('SLOT_MISSED')) {
          return;
        }
        this.spawnVoice({
          frequency: 293.66,
          endFrequency: 246.94,
          type: 'sine',
          gain: 0.13,
          attackSec: 0.01,
          decaySec: 0.3,
          filterHz: 1400,
        });
        return;
      }

      case 'EPOCH_TRANSITION': {
        if (!this.sfxEnabled || !this.allowRate('EPOCH_TRANSITION')) {
          return;
        }
        for (let i = 0; i < MAJ9_HARP_HZ.length; i += 1) {
          const hz = MAJ9_HARP_HZ[i] ?? 261.63;
          this.spawnVoice({
            frequency: hz,
            type: i % 2 === 0 ? 'triangle' : 'sine',
            gain: 0.11 - i * 0.008,
            attackSec: 0.008,
            decaySec: 0.72,
            delaySec: i * 0.055,
            detuneCents: (i - 2.5) * 2.5,
          });
        }
        return;
      }

      default: {
        const _exhaustive: never = event;
        void _exhaustive;
      }
    }
  }

  public playProtocolEvent(event: ProtocolEvent): void {
    switch (event.kind) {
      case 'PROPOSAL': {
        if (!this.sfxEnabled || !this.allowRate('PROTOCOL_PROPOSAL')) {
          return;
        }
        const root = event.tone === 'warning' ? 349.23 : 392.0;
        this.spawnVoice({
          frequency: root,
          type: 'triangle',
          gain: 0.15,
          attackSec: 0.006,
          decaySec: 0.22,
          filterHz: 2400,
        });
        this.spawnVoice({
          frequency: root * 1.5,
          type: 'sine',
          gain: 0.11,
          attackSec: 0.008,
          decaySec: 0.3,
          delaySec: 0.045,
        });
        return;
      }

      case 'QUORUM': {
        if (!this.audioEnabled || !this.allowRate('PROTOCOL_QUORUM')) {
          return;
        }
        const notes: readonly number[] =
          event.tone === 'positive'
            ? [392.0, 440.0, 523.25, 659.25]
            : [329.63, 392.0, 440.0];
        for (let i = 0; i < notes.length; i += 1) {
          const hz = notes[i] ?? 392.0;
          this.spawnVoice({
            frequency: hz,
            type: 'sine',
            gain: 0.085,
            attackSec: 0.004,
            decaySec: 0.19,
            delaySec: i * 0.04,
            filterHz: 2600,
          });
        }
        return;
      }

      case 'FINALIZED': {
        if (!this.sfxEnabled || !this.allowRate('PROTOCOL_FINALIZED')) {
          return;
        }
        for (let i = 0; i < 4; i += 1) {
          const hz = MAJ9_HARP_HZ[i] ?? 392.0;
          this.spawnVoice({
            frequency: hz * 1.5,
            type: i % 2 === 0 ? 'triangle' : 'sine',
            gain: 0.11 - i * 0.014,
            attackSec: 0.006,
            decaySec: 0.48,
            delaySec: i * 0.045,
            detuneCents: (i - 1.5) * 2,
          });
        }
        return;
      }

      case 'TIMEOUT': {
        if (!this.sfxEnabled || !this.allowRate('PROTOCOL_TIMEOUT')) {
          return;
        }
        this.spawnVoice({
          frequency: 293.66,
          endFrequency: 233.08,
          type: 'sine',
          gain: 0.13,
          attackSec: 0.01,
          decaySec: 0.28,
          filterHz: 1400,
        });
        return;
      }

      case 'FAULT': {
        if (!this.sfxEnabled || !this.allowRate('PROTOCOL_FAULT')) {
          return;
        }
        this.spawnVoice({
          frequency: 270,
          endFrequency: 180,
          type: 'triangle',
          gain: 0.17,
          attackSec: 0.003,
          decaySec: 0.12,
          filterHz: 1100,
          filterQ: 2.4,
        });
        this.spawnVoice({
          frequency: 215,
          endFrequency: 145,
          type: 'triangle',
          gain: 0.14,
          attackSec: 0.003,
          decaySec: 0.15,
          delaySec: 0.085,
          filterHz: 950,
          filterQ: 2.1,
        });
        return;
      }

      default: {
        const _exhaustive: never = event.kind;
        void _exhaustive;
      }
    }
  }

  public playChirp(): void {
    if (!this.audioEnabled || !this.allowRate('chirp')) {
      return;
    }
    this.spawnVoice({
      frequency: 660,
      endFrequency: 1020,
      type: 'sine',
      gain: 0.11,
      attackSec: 0.006,
      decaySec: 0.095,
    });
    this.spawnVoice({
      frequency: 980,
      endFrequency: 1240,
      type: 'triangle',
      gain: 0.065,
      attackSec: 0.005,
      decaySec: 0.08,
      delaySec: 0.065,
    });
  }

  public playHop(): void {
    if (!this.audioEnabled || !this.allowRate('hop')) {
      return;
    }
    this.spawnVoice({
      frequency: 220,
      endFrequency: 460,
      type: 'sine',
      gain: 0.11,
      attackSec: 0.004,
      decaySec: 0.085,
      filterHz: 1800,
    });
  }

  public playReedPluck(index: number): void {
    if (!this.audioEnabled || !this.allowRate('reed')) {
      return;
    }
    const safeIdx =
      ((Math.trunc(index) % PENTATONIC_HZ.length) + PENTATONIC_HZ.length) %
      PENTATONIC_HZ.length;
    const hz = PENTATONIC_HZ[safeIdx] ?? 392.0;
    this.playRhodesPluck(hz, 0.095);
  }

  public playTick(): void {
    if (!this.sfxEnabled || !this.allowRate('tick')) {
      return;
    }
    this.spawnVoice({
      frequency: 1120,
      endFrequency: 640,
      type: 'triangle',
      gain: 0.055,
      attackSec: 0.002,
      decaySec: 0.032,
      filterHz: 2200,
    });
  }

  private playRhodesPluck(frequency: number, gain: number): void {
    this.spawnVoice({
      frequency,
      type: 'sine',
      gain,
      attackSec: 0.005,
      decaySec: 0.34,
    });
    this.spawnVoice({
      frequency: frequency * 2,
      type: 'triangle',
      gain: gain * 0.34,
      attackSec: 0.003,
      decaySec: 0.16,
      detuneCents: 3,
      filterHz: 2800,
    });
  }

  private allowRate(key: string): boolean {
    const minInterval = RATE_LIMIT_MS[key] ?? 80;
    const now = nowMs();
    const prev = this.lastPlayedMs.get(key);
    if (prev !== undefined && now - prev < minInterval) {
      return false;
    }
    this.lastPlayedMs.set(key, now);
    return true;
  }

  private ensureContext(): AudioContext | null {
    if (this.context !== null) {
      if (this.context.state === 'suspended') {
        void this.context.resume().catch(() => {});
      }
      return this.context;
    }

    const Ctor = resolveAudioContextCtor();
    if (Ctor === null) {
      return null;
    }

    try {
      const ctx = new Ctor();
      const lowpass = ctx.createBiquadFilter();
      lowpass.type = 'lowpass';
      lowpass.frequency.value = VINYL_LOWPASS_HZ;
      lowpass.Q.value = VINYL_LOWPASS_Q;

      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = COMPRESSOR_THRESHOLD_DB;
      compressor.ratio.value = COMPRESSOR_RATIO;
      compressor.knee.value = 12;
      compressor.attack.value = 0.005;
      compressor.release.value = 0.14;

      const master = ctx.createGain();
      master.gain.value = MASTER_GAIN;

      lowpass.connect(compressor);
      compressor.connect(master);
      master.connect(ctx.destination);

      this.context = ctx;
      this.busInput = lowpass;
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
      return ctx;
    } catch {
      return null;
    }
  }

  private spawnVoice(spec: VoiceSpec): void {
    if (this.activeVoices >= MAX_VOICES) {
      return;
    }
    const ctx = this.ensureContext();
    const bus = this.busInput;
    if (ctx === null || bus === null || ctx.state !== 'running') {
      return;
    }

    const start = ctx.currentTime + (spec.delaySec ?? 0);
    const peakTime = start + Math.max(0.002, spec.attackSec);
    const endTime = peakTime + Math.max(0.02, spec.decaySec);

    const osc = ctx.createOscillator();
    osc.type = spec.type;
    osc.frequency.setValueAtTime(spec.frequency, start);
    if (spec.endFrequency !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(
        Math.max(20, spec.endFrequency),
        endTime,
      );
    }
    if (spec.detuneCents !== undefined) {
      osc.detune.setValueAtTime(spec.detuneCents, start);
    }

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, start);
    env.gain.linearRampToValueAtTime(Math.max(0.0002, spec.gain), peakTime);
    env.gain.exponentialRampToValueAtTime(0.0001, endTime);

    let voiceFilter: BiquadFilterNode | null = null;
    if (spec.filterHz !== undefined) {
      voiceFilter = ctx.createBiquadFilter();
      voiceFilter.type = 'lowpass';
      voiceFilter.frequency.setValueAtTime(spec.filterHz, start);
      if (spec.filterQ !== undefined) {
        voiceFilter.Q.setValueAtTime(spec.filterQ, start);
      }
      osc.connect(voiceFilter);
      voiceFilter.connect(env);
    } else {
      osc.connect(env);
    }

    env.connect(bus);

    this.activeVoices += 1;
    let released = false;
    const release = (): void => {
      if (released) {
        return;
      }
      released = true;
      this.activeVoices = Math.max(0, this.activeVoices - 1);
      osc.disconnect();
      if (voiceFilter !== null) {
        voiceFilter.disconnect();
      }
      env.disconnect();
    };

    osc.onended = release;
    osc.start(start);
    osc.stop(endTime + 0.02);
  }
}
