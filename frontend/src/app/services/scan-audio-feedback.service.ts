import { Injectable, signal } from '@angular/core';
import { ScanOutcome } from '../models/inventory.model';

export const SCAN_AUDIO_MUTE_STORAGE_KEY = 'inventorypack.scanAudio.muted';
const DEFERRED_CUE_MAX_AGE_MS = 750;

export type ScanAudioCue = 'matched' | 'duplicate' | 'out-of-scope' | 'error';

export interface ScanToneSpec {
  readonly waveform: OscillatorType;
  readonly frequencyHz: number;
  readonly startOffsetSec: number;
  readonly durationSec: number;
  readonly attackSec: number;
  readonly releaseSec: number;
  readonly gain: number;
}

export const SCAN_AUDIO_CUES: Record<ScanAudioCue, readonly ScanToneSpec[]> = {
  matched: [
    {
      waveform: 'sine',
      frequencyHz: 1046.5,
      startOffsetSec: 0,
      durationSec: 0.15,
      attackSec: 0.006,
      releaseSec: 0.11,
      gain: 0.28,
    },
  ],
  duplicate: [
    {
      waveform: 'triangle',
      frequencyHz: 659.25,
      startOffsetSec: 0,
      durationSec: 0.065,
      attackSec: 0.006,
      releaseSec: 0.025,
      gain: 0.24,
    },
    {
      waveform: 'triangle',
      frequencyHz: 659.25,
      startOffsetSec: 0.105,
      durationSec: 0.065,
      attackSec: 0.006,
      releaseSec: 0.025,
      gain: 0.24,
    },
  ],
  'out-of-scope': [
    {
      waveform: 'triangle',
      frequencyHz: 783.99,
      startOffsetSec: 0,
      durationSec: 0.11,
      attackSec: 0.006,
      releaseSec: 0.04,
      gain: 0.28,
    },
    {
      waveform: 'triangle',
      frequencyHz: 523.25,
      startOffsetSec: 0.13,
      durationSec: 0.16,
      attackSec: 0.006,
      releaseSec: 0.06,
      gain: 0.28,
    },
  ],
  error: [
    {
      waveform: 'sawtooth',
      frequencyHz: 196,
      startOffsetSec: 0,
      durationSec: 0.24,
      attackSec: 0.008,
      releaseSec: 0.06,
      gain: 0.16,
    },
  ],
};

@Injectable({ providedIn: 'root' })
export class ScanAudioFeedbackService {
  private readonly _muted = signal<boolean>(this.readMutedPreference());
  readonly muted = this._muted.asReadonly();

  private audioContext: AudioContext | null = null;
  private playbackGeneration = 0;

  toggleMuted(): boolean {
    const next = !this._muted();
    this._muted.set(next);
    this.writeMutedPreference(next);
    if (next) {
      this.playbackGeneration++;
    } else {
      this.unlock();
    }
    return next;
  }

  setMuted(muted: boolean): void {
    this._muted.set(muted);
    this.writeMutedPreference(muted);
    if (muted) {
      this.playbackGeneration++;
    } else {
      this.unlock();
    }
  }

  unlock(): void {
    if (this._muted()) {
      return;
    }
    const ctx = this.getOrCreateAudioContext();
    if (!ctx) {
      return;
    }
    if (this.isResumableState(ctx.state)) {
      try {
        void ctx.resume().catch(() => {});
      } catch {
        // Ignore resume errors in restricted environments
      }
    }
  }

  playOutcome(outcome: ScanOutcome): void {
    switch (outcome) {
      case 'Matched':
        this.play('matched');
        break;
      case 'Duplicate':
        this.play('duplicate');
        break;
      case 'OutOfScopeMvo':
      case 'OutOfScopeSubaccount':
        this.play('out-of-scope');
        break;
    }
  }

  playError(): void {
    this.play('error');
  }

  play(cue: ScanAudioCue): void {
    if (this._muted()) {
      return;
    }
    const ctx = this.getOrCreateAudioContext();
    if (!ctx) {
      return;
    }
    if (this.isResumableState(ctx.state)) {
      const generation = ++this.playbackGeneration;
      const queuedAt = Date.now();
      try {
        void ctx
          .resume()
          .then(() => {
            if (
              generation === this.playbackGeneration &&
              !this._muted() &&
              ctx.state === 'running' &&
              Date.now() - queuedAt <= DEFERRED_CUE_MAX_AGE_MS
            ) {
              this.scheduleCue(ctx, cue);
            }
          })
          .catch(() => {});
      } catch {
        // Ignore resume errors
      }
      return;
    }
    if (ctx.state === 'running') {
      this.playbackGeneration++;
      this.scheduleCue(ctx, cue);
    }
  }

  private scheduleCue(ctx: AudioContext, cue: ScanAudioCue): void {
    try {
      for (const tone of SCAN_AUDIO_CUES[cue]) {
        const startAt = ctx.currentTime + tone.startOffsetSec;
        const sustainEnd = Math.max(
          startAt + tone.attackSec,
          startAt + tone.durationSec - tone.releaseSec,
        );
        const endAt = startAt + tone.durationSec;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = tone.waveform;
        osc.frequency.setValueAtTime(tone.frequencyHz, startAt);
        gain.gain.setValueAtTime(0.0001, startAt);
        gain.gain.linearRampToValueAtTime(tone.gain, startAt + tone.attackSec);
        if (sustainEnd > startAt + tone.attackSec) {
          gain.gain.setValueAtTime(tone.gain, sustainEnd);
        }
        gain.gain.exponentialRampToValueAtTime(0.0001, endAt);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.onended = () => {
          try {
            osc.disconnect();
            gain.disconnect();
          } catch {
            // Ignore cleanup errors on disconnected nodes
          }
        };
        osc.start(startAt);
        osc.stop(endAt + 0.01);
      }
    } catch {
      // Non-fatal: audio synthesis errors must never break scan flow
    }
  }

  private isResumableState(state: AudioContextState | string): boolean {
    return state === 'suspended' || state === 'interrupted';
  }

  private getOrCreateAudioContext(): AudioContext | null {
    if (this.audioContext && (this.audioContext.state as string) === 'closed') {
      this.audioContext = null;
    }
    if (this.audioContext) {
      return this.audioContext;
    }
    const Ctor = this.resolveAudioContextConstructor();
    if (!Ctor) {
      return null;
    }
    try {
      this.audioContext = new Ctor();
      return this.audioContext;
    } catch {
      return null;
    }
  }

  private resolveAudioContextConstructor(): typeof AudioContext | undefined {
    if (typeof window === 'undefined') {
      return undefined;
    }
    return (
      window.AudioContext ??
      (window as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    );
  }

  private readMutedPreference(): boolean {
    if (typeof window === 'undefined') {
      return false;
    }
    try {
      return window.localStorage?.getItem(SCAN_AUDIO_MUTE_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  }

  private writeMutedPreference(muted: boolean): void {
    if (typeof window === 'undefined') {
      return;
    }
    try {
      window.localStorage?.setItem(SCAN_AUDIO_MUTE_STORAGE_KEY, muted ? 'true' : 'false');
    } catch {
      // Ignore storage errors (private mode / quota / disabled storage)
    }
  }
}
