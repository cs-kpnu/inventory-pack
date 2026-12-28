import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import {
  SCAN_AUDIO_CUES,
  SCAN_AUDIO_MUTE_STORAGE_KEY,
  ScanAudioCue,
  ScanAudioFeedbackService,
} from './scan-audio-feedback.service';

interface RecordedOscillator {
  type: OscillatorType;
  frequencySetValueAtTime: Array<[number, number]>;
  gainSetValueAtTime: Array<[number, number]>;
  gainLinearRamp: Array<[number, number]>;
  gainExpRamp: Array<[number, number]>;
  startArgs: number[];
  stopArgs: number[];
  disconnect: ReturnType<typeof vi.fn>;
  gainDisconnect: ReturnType<typeof vi.fn>;
  triggerEnded: () => void;
}

function createMockAudioContext(options?: {
  initialState?: AudioContextState;
  currentTime?: number;
  resumeImpl?: (ctx: { state: AudioContextState }) => Promise<void>;
}) {
  const createdOscillators: RecordedOscillator[] = [];
  const stateObj: { state: AudioContextState } = {
    state: options?.initialState ?? 'running',
  };
  const resume = vi.fn().mockImplementation(async () => {
    if (options?.resumeImpl) {
      await options.resumeImpl(stateObj);
    } else {
      stateObj.state = 'running';
    }
  });
  const destination = {} as AudioDestinationNode;

  const instance = {
    get state() {
      return stateObj.state;
    },
    currentTime: options?.currentTime ?? 10,
    destination,
    resume,
    createOscillator: vi.fn(() => {
      const rec: RecordedOscillator = {
        type: 'sine',
        frequencySetValueAtTime: [],
        gainSetValueAtTime: [],
        gainLinearRamp: [],
        gainExpRamp: [],
        startArgs: [],
        stopArgs: [],
        disconnect: vi.fn(),
        gainDisconnect: vi.fn(),
        triggerEnded: () => undefined,
      };
      let onendedHandler: (() => void) | null = null;
      const oscNode = {
        get type() {
          return rec.type;
        },
        set type(val: OscillatorType) {
          rec.type = val;
        },
        frequency: {
          setValueAtTime: vi.fn((freq: number, at: number) => {
            rec.frequencySetValueAtTime.push([freq, at]);
          }),
        },
        connect: vi.fn(),
        disconnect: rec.disconnect,
        start: vi.fn((when: number) => {
          rec.startArgs.push(when);
        }),
        stop: vi.fn((when: number) => {
          rec.stopArgs.push(when);
        }),
        set onended(fn: (() => void) | null) {
          onendedHandler = fn;
        },
        get onended() {
          return onendedHandler;
        },
      };
      rec.triggerEnded = () => onendedHandler?.();
      createdOscillators.push(rec);
      return oscNode;
    }),
    createGain: vi.fn(() => {
      const latest = createdOscillators[createdOscillators.length - 1];
      return {
        gain: {
          setValueAtTime: vi.fn((val: number, at: number) => {
            latest?.gainSetValueAtTime.push([val, at]);
          }),
          linearRampToValueAtTime: vi.fn((val: number, at: number) => {
            latest?.gainLinearRamp.push([val, at]);
          }),
          exponentialRampToValueAtTime: vi.fn((val: number, at: number) => {
            latest?.gainExpRamp.push([val, at]);
          }),
        },
        connect: vi.fn(),
        disconnect: latest ? latest.gainDisconnect : vi.fn(),
      };
    }),
  };

  const Ctor = vi.fn(function MockAudioContext() {
    return instance;
  }) as unknown as typeof AudioContext;

  return { Ctor, instance, createdOscillators, resume, stateObj };
}

describe('ScanAudioFeedbackService', () => {
  const originalLocalStorageDescriptor = Object.getOwnPropertyDescriptor(window, 'localStorage');
  const originalAudioContextDescriptor = Object.getOwnPropertyDescriptor(window, 'AudioContext');
  const originalWebkitAudioContextDescriptor = Object.getOwnPropertyDescriptor(
    window,
    'webkitAudioContext',
  );

  afterEach(() => {
    vi.useRealTimers();
    if (originalLocalStorageDescriptor) {
      Object.defineProperty(window, 'localStorage', originalLocalStorageDescriptor);
    }
    if (originalAudioContextDescriptor) {
      Object.defineProperty(window, 'AudioContext', originalAudioContextDescriptor);
    } else {
      delete (window as unknown as { AudioContext?: unknown }).AudioContext;
    }
    if (originalWebkitAudioContextDescriptor) {
      Object.defineProperty(window, 'webkitAudioContext', originalWebkitAudioContextDescriptor);
    } else {
      delete (window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext;
    }
    vi.restoreAllMocks();
  });

  function mockLocalStorage(initial?: Record<string, string>) {
    const store = new Map<string, string>(Object.entries(initial ?? {}));
    const storage: Storage = {
      get length() {
        return store.size;
      },
      clear: () => store.clear(),
      getItem: (key: string) => store.get(key) ?? null,
      key: (index: number) => Array.from(store.keys())[index] ?? null,
      removeItem: (key: string) => {
        store.delete(key);
      },
      setItem: (key: string, value: string) => {
        store.set(key, String(value));
      },
    };
    Object.defineProperty(window, 'localStorage', { configurable: true, value: storage });
    return storage;
  }

  function installAudioContext(Ctor: typeof AudioContext | undefined) {
    Object.defineProperty(window, 'AudioContext', {
      configurable: true,
      writable: true,
      value: Ctor,
    });
    Object.defineProperty(window, 'webkitAudioContext', {
      configurable: true,
      writable: true,
      value: undefined,
    });
  }

  it('defaults to unmuted, reads persisted muted preference, and tolerates throwing localStorage', () => {
    const storage = mockLocalStorage();
    TestBed.configureTestingModule({});
    expect(TestBed.inject(ScanAudioFeedbackService).muted()).toBe(false);
    TestBed.resetTestingModule();

    storage.setItem(SCAN_AUDIO_MUTE_STORAGE_KEY, 'true');
    TestBed.configureTestingModule({});
    expect(TestBed.inject(ScanAudioFeedbackService).muted()).toBe(true);
    TestBed.resetTestingModule();

    storage.setItem(SCAN_AUDIO_MUTE_STORAGE_KEY, 'false');
    TestBed.configureTestingModule({});
    expect(TestBed.inject(ScanAudioFeedbackService).muted()).toBe(false);
    TestBed.resetTestingModule();

    storage.setItem(SCAN_AUDIO_MUTE_STORAGE_KEY, 'invalid-value');
    TestBed.configureTestingModule({});
    expect(TestBed.inject(ScanAudioFeedbackService).muted()).toBe(false);
    TestBed.resetTestingModule();

    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get: () => {
        throw new Error('Storage blocked');
      },
    });
    TestBed.configureTestingModule({});
    const service = TestBed.inject(ScanAudioFeedbackService);
    expect(service.muted()).toBe(false);
    expect(() => service.toggleMuted()).not.toThrow();
    expect(service.muted()).toBe(true);
  });

  it('toggleMuted and setMuted update signal, persist to localStorage, and unlock when unmuting', () => {
    const storage = mockLocalStorage();
    const { Ctor, resume } = createMockAudioContext({ initialState: 'suspended' });
    installAudioContext(Ctor);

    TestBed.configureTestingModule({});
    const service = TestBed.inject(ScanAudioFeedbackService);

    expect(Ctor).not.toHaveBeenCalled();

    expect(service.toggleMuted()).toBe(true);
    expect(service.muted()).toBe(true);
    expect(storage.getItem(SCAN_AUDIO_MUTE_STORAGE_KEY)).toBe('true');
    expect(Ctor).not.toHaveBeenCalled();

    expect(service.toggleMuted()).toBe(false);
    expect(service.muted()).toBe(false);
    expect(storage.getItem(SCAN_AUDIO_MUTE_STORAGE_KEY)).toBe('false');
    expect(Ctor).toHaveBeenCalledTimes(1);
    expect(resume).toHaveBeenCalledTimes(1);

    service.setMuted(true);
    expect(service.muted()).toBe(true);
    expect(storage.getItem(SCAN_AUDIO_MUTE_STORAGE_KEY)).toBe('true');

    service.setMuted(false);
    expect(service.muted()).toBe(false);
    expect(storage.getItem(SCAN_AUDIO_MUTE_STORAGE_KEY)).toBe('false');
  });

  it('does not throw when AudioContext is unavailable', () => {
    mockLocalStorage();
    installAudioContext(undefined);

    TestBed.configureTestingModule({});
    const service = TestBed.inject(ScanAudioFeedbackService);

    expect(() => service.unlock()).not.toThrow();
    expect(() => service.playOutcome('Matched')).not.toThrow();
    expect(() => service.playOutcome('Duplicate')).not.toThrow();
    expect(() => service.playOutcome('OutOfScopeMvo')).not.toThrow();
    expect(() => service.playOutcome('OutOfScopeSubaccount')).not.toThrow();
    expect(() => service.playError()).not.toThrow();
  });

  it('skips creating AudioContext and plays zero oscillators when muted', () => {
    mockLocalStorage({ [SCAN_AUDIO_MUTE_STORAGE_KEY]: 'true' });
    const { Ctor, createdOscillators } = createMockAudioContext();
    installAudioContext(Ctor);

    TestBed.configureTestingModule({});
    const service = TestBed.inject(ScanAudioFeedbackService);

    service.playOutcome('Matched');
    service.playOutcome('Duplicate');
    service.playOutcome('OutOfScopeMvo');
    service.playOutcome('OutOfScopeSubaccount');
    service.playError();
    service.unlock();

    expect(Ctor).not.toHaveBeenCalled();
    expect(createdOscillators).toHaveLength(0);
  });

  it('schedules exact oscillators, waveforms, frequencies, and envelopes for each outcome and error', () => {
    mockLocalStorage();
    const { Ctor, createdOscillators } = createMockAudioContext({ currentTime: 5 });
    installAudioContext(Ctor);

    TestBed.configureTestingModule({});
    const service = TestBed.inject(ScanAudioFeedbackService);

    const cases: Array<{ invoke: () => void; cue: ScanAudioCue }> = [
      { invoke: () => service.playOutcome('Matched'), cue: 'matched' },
      { invoke: () => service.playOutcome('Duplicate'), cue: 'duplicate' },
      { invoke: () => service.playOutcome('OutOfScopeMvo'), cue: 'out-of-scope' },
      { invoke: () => service.playOutcome('OutOfScopeSubaccount'), cue: 'out-of-scope' },
      { invoke: () => service.playError(), cue: 'error' },
    ];

    for (const testCase of cases) {
      createdOscillators.length = 0;
      testCase.invoke();

      const expectedTones = SCAN_AUDIO_CUES[testCase.cue];
      expect(createdOscillators).toHaveLength(expectedTones.length);

      expectedTones.forEach((tone, index) => {
        const osc = createdOscillators[index];
        const startAt = 5 + tone.startOffsetSec;
        const sustainEnd = Math.max(
          startAt + tone.attackSec,
          startAt + tone.durationSec - tone.releaseSec,
        );
        const endAt = startAt + tone.durationSec;

        expect(osc.type).toBe(tone.waveform);
        expect(osc.frequencySetValueAtTime).toEqual([[tone.frequencyHz, startAt]]);
        expect(osc.gainSetValueAtTime[0]).toEqual([0.0001, startAt]);
        expect(osc.gainLinearRamp).toEqual([[tone.gain, startAt + tone.attackSec]]);
        if (sustainEnd > startAt + tone.attackSec) {
          expect(osc.gainSetValueAtTime[1]).toEqual([tone.gain, sustainEnd]);
        } else {
          expect(osc.gainSetValueAtTime).toHaveLength(1);
        }
        expect(osc.gainExpRamp).toEqual([[0.0001, endAt]]);
        expect(osc.startArgs).toEqual([startAt]);
        expect(osc.stopArgs).toEqual([endAt + 0.01]);

        osc.triggerEnded();
        expect(osc.disconnect).toHaveBeenCalledTimes(1);
        expect(osc.gainDisconnect).toHaveBeenCalledTimes(1);
      });
    }
  });

  it('resumes suspended AudioContext before scheduling and stays silent if muted before resolve', async () => {
    mockLocalStorage();
    let resolveResume!: () => void;
    const { Ctor, createdOscillators, resume, stateObj } = createMockAudioContext({
      initialState: 'suspended',
      resumeImpl: (s) =>
        new Promise<void>((resolve) => {
          resolveResume = () => {
            s.state = 'running';
            resolve();
          };
        }),
    });
    installAudioContext(Ctor);

    TestBed.configureTestingModule({});
    const service = TestBed.inject(ScanAudioFeedbackService);

    service.playOutcome('Matched');
    expect(resume).toHaveBeenCalledTimes(1);
    expect(createdOscillators).toHaveLength(0);

    resolveResume();
    await Promise.resolve();
    await Promise.resolve();
    expect(createdOscillators).toHaveLength(1);

    // Reset to suspended and mute while resume is pending -> stays silent
    stateObj.state = 'suspended';
    createdOscillators.length = 0;
    service.playOutcome('Duplicate');
    expect(createdOscillators).toHaveLength(0);

    service.setMuted(true);
    resolveResume();
    await Promise.resolve();
    await Promise.resolve();
    expect(createdOscillators).toHaveLength(0);

    // Mute -> unmute while resume() is pending does NOT play the stale pre-mute cue
    let resolvePending1!: () => void;
    let resolvePending2!: () => void;
    const pendingResolvers: Array<() => void> = [];
    stateObj.state = 'suspended';
    service.setMuted(false);
    resume.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          pendingResolvers.push(() => {
            stateObj.state = 'running';
            resolve();
          });
        }),
    );

    service.playOutcome('Matched');
    expect(pendingResolvers).toHaveLength(1);
    resolvePending1 = pendingResolvers[0];

    service.setMuted(true);
    service.setMuted(false); // calls unlock() while resume is still pending
    resolvePending1();
    await Promise.resolve();
    await Promise.resolve();
    expect(createdOscillators).toHaveLength(0);

    // Two queued play() calls while suspended only play the latest cue when resume() resolves
    stateObj.state = 'suspended';
    pendingResolvers.length = 0;
    createdOscillators.length = 0;

    service.playOutcome('Matched'); // 1 sine osc
    service.playOutcome('Duplicate'); // 2 triangle oscs
    expect(pendingResolvers).toHaveLength(2);
    resolvePending1 = pendingResolvers[0];
    resolvePending2 = pendingResolvers[1];

    resolvePending1();
    await Promise.resolve();
    await Promise.resolve();
    expect(createdOscillators).toHaveLength(0);

    resolvePending2();
    await Promise.resolve();
    await Promise.resolve();
    expect(createdOscillators).toHaveLength(2);
    expect(createdOscillators.every((osc) => osc.type === 'triangle')).toBe(true);
  });

  it('drops stale deferred resume() cues older than 750ms', async () => {
    vi.useFakeTimers();
    mockLocalStorage();
    let resolveResume!: () => void;
    const { Ctor, createdOscillators, stateObj } = createMockAudioContext({
      initialState: 'suspended',
      resumeImpl: (s) =>
        new Promise<void>((resolve) => {
          resolveResume = () => {
            s.state = 'running';
            resolve();
          };
        }),
    });
    installAudioContext(Ctor);

    TestBed.configureTestingModule({});
    const service = TestBed.inject(ScanAudioFeedbackService);

    service.playOutcome('Matched');
    expect(stateObj.state).toBe('suspended');
    vi.advanceTimersByTime(751);

    resolveResume();
    await Promise.resolve();
    await Promise.resolve();
    expect(createdOscillators).toHaveLength(0);
  });

  it('handles iOS Safari interrupted state via resume() and recreates a closed AudioContext', async () => {
    mockLocalStorage();
    const first = createMockAudioContext({ initialState: 'interrupted' as AudioContextState });
    const second = createMockAudioContext({ initialState: 'running' });

    let callCount = 0;
    const Ctor = vi.fn(function MockSequentialAudioContext() {
      callCount++;
      return callCount === 1 ? first.instance : second.instance;
    }) as unknown as typeof AudioContext;
    installAudioContext(Ctor);

    TestBed.configureTestingModule({});
    const service = TestBed.inject(ScanAudioFeedbackService);

    service.playOutcome('Matched');
    expect(first.resume).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    await Promise.resolve();
    expect(first.createdOscillators).toHaveLength(1);

    // Closed context is discarded and recreated
    first.stateObj.state = 'closed';
    service.playError();
    expect(Ctor).toHaveBeenCalledTimes(2);
    expect(second.createdOscillators).toHaveLength(1);
    expect(second.createdOscillators[0].type).toBe('sawtooth');
  });
});
