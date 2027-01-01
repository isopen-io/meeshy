import { describe, expect, test } from 'bun:test';

import { TALKIE_CODECS } from '@meeshy/shared/types/talkie-constants';

import { aacConfigFor, createTalkieCapture, talkieEncodingSupported, type TalkieEncoderEnv } from './talkie-encoder';
import { TALKIE_WEB_CODEC } from './talkie-sender';

/**
 * L'ENCODAGE DU TALKIE PAR LE NAVIGATEUR (#16641) — le bouton n'existe que là où
 * le navigateur capte ET encode l'AAC ADTS ; ailleurs, le message vocal.
 */

const probing = (supported: boolean | 'throws'): NonNullable<TalkieEncoderEnv['AudioEncoder']> =>
  Object.assign(function Encoder() {}, {
    isConfigSupported: async () => {
      if (supported === 'throws') throw new Error('nope');
      return { supported };
    },
  }) as unknown as NonNullable<TalkieEncoderEnv['AudioEncoder']>;

const Processor = function Processor() {} as unknown as NonNullable<TalkieEncoderEnv['MediaStreamTrackProcessor']>;
const getUserMedia = async () => ({}) as MediaStream;

describe('talkieEncodingSupported', () => {
  test('Chrome / Edge : processeur de piste + AAC ADTS accepté ⇒ oui', async () => {
    expect(await talkieEncodingSupported({ AudioEncoder: probing(true), MediaStreamTrackProcessor: Processor, getUserMedia })).toBe(true);
  });

  test('Firefox : l’encodeur refuse l’AAC ⇒ non', async () => {
    expect(await talkieEncodingSupported({ AudioEncoder: probing(false), MediaStreamTrackProcessor: Processor, getUserMedia })).toBe(false);
  });

  test('Safari : pas de processeur de piste sur la page ⇒ non', async () => {
    expect(await talkieEncodingSupported({ AudioEncoder: probing(true), getUserMedia })).toBe(false);
  });

  test('sans WebCodecs, sans micro, ou une sonde qui lève ⇒ non', async () => {
    expect(await talkieEncodingSupported({ MediaStreamTrackProcessor: Processor, getUserMedia })).toBe(false);
    expect(await talkieEncodingSupported({ AudioEncoder: probing(true), MediaStreamTrackProcessor: Processor })).toBe(false);
    expect(await talkieEncodingSupported({ AudioEncoder: probing('throws'), MediaStreamTrackProcessor: Processor, getUserMedia })).toBe(false);
  });

  test('la configuration demande des trames ADTS, mono, 64 kb/s — l’encodage que le receveur décode', () => {
    expect(aacConfigFor(48_000, 1)).toEqual({ codec: 'mp4a.40.2', sampleRate: 48_000, numberOfChannels: 1, bitrate: 64_000, aac: { format: 'adts' } });
  });

  test('une capture sans encodeur ne s’ouvre pas', async () => {
    const failure = await createTalkieCapture({ getUserMedia })({ onFrame: () => undefined }).then(
      () => null,
      (error: unknown) => (error instanceof Error ? error.message : null),
    );
    expect(failure).toBe('talkie-unsupported');
  });
});

describe('le micro ouvert pendant qu’une voix arrive (#26825)', () => {
  test('il demande l’annulation d’écho : c’est elle, et elle seule, qui empêche la voix reçue de repartir vers son auteur', async () => {
    const asked: MediaStreamConstraints[] = [];
    const refusing = async (constraints: MediaStreamConstraints): Promise<MediaStream> => {
      asked.push(constraints);
      throw new Error('NotAllowedError');
    };
    await createTalkieCapture({ AudioEncoder: probing(true), MediaStreamTrackProcessor: Processor, getUserMedia: refusing })({ onFrame: () => undefined }).catch(() => undefined);
    expect(asked).toEqual([{ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } }]);
  });
});

describe('le niveau du micro pour l’onde de l’en-tête (#17338)', () => {
  function liveEnv(frames: readonly (readonly number[])[]) {
    let stopped = 0;
    const track = { stop: () => void (stopped += 1) } as unknown as MediaStreamTrack;
    const stream = { getAudioTracks: () => [track], getTracks: () => [track] } as unknown as MediaStream;
    const audioData = (samples: readonly number[]) => ({
      sampleRate: 48_000,
      numberOfChannels: 1,
      numberOfFrames: samples.length,
      copyTo: (destination: Float32Array) => destination.set(samples),
      close: () => undefined,
    });
    const queue = frames.map(audioData);
    const Processor = function Processor() {
      return { readable: new ReadableStream({ pull: (controller) => (queue.length > 0 ? controller.enqueue(queue.shift()) : undefined) }) };
    } as unknown as NonNullable<TalkieEncoderEnv['MediaStreamTrackProcessor']>;
    const Encoder = function Encoder() {
      const encoder = { state: 'unconfigured', configure: () => void (encoder.state = 'configured'), encode: () => undefined, flush: async () => undefined, close: () => void (encoder.state = 'closed') };
      return encoder;
    } as unknown as NonNullable<TalkieEncoderEnv['AudioEncoder']>;
    const env: TalkieEncoderEnv = { AudioEncoder: Encoder, MediaStreamTrackProcessor: Processor, getUserMedia: async () => stream };
    return { env, stopped: () => stopped };
  }

  test('chaque tampon capté pousse sa moyenne quadratique au compteur, et l’arrêt le remet au silence', async () => {
    const pushed: number[] = [];
    let resets = 0;
    const meter = { push: (rms: number) => void pushed.push(rms), reset: () => void (resets += 1) };
    const { env } = liveEnv([[0.5, -0.5, 0.5, -0.5], [0, 0]]);
    const capture = await createTalkieCapture(env, { meter })({ onFrame: () => undefined });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(pushed).toEqual([0.5, 0]);
    await capture.stop();
    expect(resets).toBe(1);
  });
});

/**
 * SAFARI ET FIREFOX (#16699) — Safari 26+ expose le processeur de piste
 * seulement dans un worker : la sonde et la capture passent alors par un
 * worker qui encode l'AAC ADTS lui-même, le contrat inchangé. Firefox ne
 * sait pas encoder l'AAC nulle part : la sonde rend `false`, l'interface
 * propose le message vocal — jamais un bouton qui échoue. Le worker est une
 * doublure : un port `post` / `listen` / `terminate`, comme pour les effets
 * d'appel (`video-effects-pipeline`).
 */

type WorkerReply =
  | { readonly kind: 'probe'; readonly supported: boolean }
  | { readonly kind: 'ready' }
  | { readonly kind: 'frame'; readonly bytes: Uint8Array; readonly durationMs: number; readonly rms: number | null }
  | { readonly kind: 'error' };

type WorkerMessage =
  | { readonly kind: 'probe' }
  | { readonly kind: 'start'; readonly track: MediaStreamTrack }
  | { readonly kind: 'stop' };

type FakePort = {
  readonly post: (message: WorkerMessage, transfer: readonly Transferable[]) => void;
  readonly listen: (handler: (reply: WorkerReply) => void) => void;
  readonly terminate: () => void;
};

type WorkerAnswers = {
  readonly probe?: boolean;
  readonly probeError?: boolean;
  readonly startError?: boolean;
  readonly frames?: readonly Array<{ readonly bytes: Uint8Array; readonly durationMs: number; readonly rms: number | null }>;
};

function fakeWorker(answers: WorkerAnswers = {}) {
  const posted: Array<{ message: WorkerMessage; transfer: readonly Transferable[] }> = [];
  let handler: ((reply: WorkerReply) => void) | null = null;
  const state = { terminated: false };
  let calls = 0;
  const port: FakePort = {
    post: (message, transfer) => {
      posted.push({ message, transfer });
      queueMicrotask(() => {
        if (message.kind === 'probe') handler?.(answers.probeError === true ? { kind: 'error' } : { kind: 'probe', supported: answers.probe ?? false });
        if (message.kind === 'start') {
          if (answers.startError === true) {
            handler?.({ kind: 'error' });
            return;
          }
          handler?.({ kind: 'ready' });
          (answers.frames ?? []).forEach((frame) => handler?.({ kind: 'frame', ...frame }));
        }
      });
    },
    listen: (next) => void (handler = next),
    terminate: () => void (state.terminated = true),
  };
  return { factory: () => (calls += 1, port), posted, state, calls: () => calls };
}

type EnvWithWorker = TalkieEncoderEnv & { readonly worker: () => FakePort };
const withWorker = (env: TalkieEncoderEnv, worker: () => FakePort): EnvWithWorker => ({ ...env, worker });

describe('Safari : la sonde passe par le worker (#16699)', () => {
  test('sans processeur sur le fil principal mais AAC accepté dans le worker ⇒ oui, et le worker est libéré après la sonde', async () => {
    const worker = fakeWorker({ probe: true });
    const supported = await talkieEncodingSupported(withWorker({ AudioEncoder: probing(true), getUserMedia }, worker.factory));
    expect(supported).toBe(true);
    expect(worker.calls()).toBe(1);
    expect(worker.posted.map((entry) => entry.message.kind)).toEqual(['probe']);
    expect(worker.state.terminated).toBe(true);
  });

  test('ni processeur ni encodeur sur le fil principal, worker AAC OK ⇒ oui', async () => {
    const worker = fakeWorker({ probe: true });
    expect(await talkieEncodingSupported(withWorker({ getUserMedia }, worker.factory))).toBe(true);
  });

  test('le fil principal suffit : le worker n’est jamais sollicité', async () => {
    const worker = fakeWorker({ probe: true });
    expect(await talkieEncodingSupported(withWorker({ AudioEncoder: probing(true), MediaStreamTrackProcessor: Processor, getUserMedia }, worker.factory))).toBe(true);
    expect(worker.calls()).toBe(0);
  });

  test('AAC refusé partout — fil principal et worker — ⇒ non (Firefox)', async () => {
    const worker = fakeWorker({ probe: false });
    expect(await talkieEncodingSupported(withWorker({ AudioEncoder: probing(false), MediaStreamTrackProcessor: Processor, getUserMedia }, worker.factory))).toBe(false);
  });

  test('le worker ne sait pas sonder l’AAC (pas de isConfigSupported) ⇒ non', async () => {
    const worker = fakeWorker({ probe: false });
    expect(await talkieEncodingSupported(withWorker({ AudioEncoder: probing(true), getUserMedia }, worker.factory))).toBe(false);
  });

  test('un worker qui refuse, répond en erreur ou ne se lève pas ⇒ non, sans lever', async () => {
    expect(await talkieEncodingSupported(withWorker({ AudioEncoder: probing(true), getUserMedia }, fakeWorker({ probeError: true }).factory))).toBe(false);
    const broken = (): FakePort => {
      throw new Error('no worker');
    };
    expect(await talkieEncodingSupported(withWorker({ AudioEncoder: probing(true), getUserMedia }, broken))).toBe(false);
  });

  test('sans micro, même un worker AAC OK ne suffit pas ⇒ non', async () => {
    const worker = fakeWorker({ probe: true });
    expect(await talkieEncodingSupported(withWorker({ AudioEncoder: probing(true) }, worker.factory))).toBe(false);
  });
});

describe('Safari : la capture passe par le worker (#16699)', () => {
  function mic() {
    let stopped = 0;
    const track = { stop: () => void (stopped += 1) } as unknown as MediaStreamTrack;
    const stream = { getAudioTracks: () => [track], getTracks: () => [track] } as unknown as MediaStream;
    return { stream, track, stopped: () => stopped };
  }

  test('sans processeur sur le fil principal, la piste part au worker et ses trames remontent en ordre, avec leur niveau', async () => {
    const { stream, track, stopped } = mic();
    let asked = 0;
    const worker = fakeWorker({
      frames: [
        { bytes: new Uint8Array([1, 2, 3]), durationMs: 21.33, rms: 0.5 },
        { bytes: new Uint8Array([4, 5]), durationMs: 21.33, rms: 0.25 },
      ],
    });
    const received: Array<{ bytes: Uint8Array; durationMs: number }> = [];
    const pushed: number[] = [];
    let resets = 0;
    const meter = { push: (rms: number) => void pushed.push(rms), reset: () => void (resets += 1) };
    const capture = await createTalkieCapture(
      withWorker(
        {
          getUserMedia: async () => (asked += 1, stream),
        },
        worker.factory,
      ),
      { meter },
    )({ onFrame: (bytes, durationMs) => void received.push({ bytes, durationMs }) });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(asked).toBe(1);
    expect(worker.posted.map((entry) => entry.message.kind)).toEqual(['start']);
    expect(worker.posted[0]?.message).toMatchObject({ kind: 'start', track });
    expect(worker.posted[0]?.transfer).toContain(track);
    expect(received).toEqual([
      { bytes: new Uint8Array([1, 2, 3]), durationMs: 21.33 },
      { bytes: new Uint8Array([4, 5]), durationMs: 21.33 },
    ]);
    expect(pushed).toEqual([0.5, 0.25]);
    await capture.stop();
    expect(worker.posted.map((entry) => entry.message.kind)).toEqual(['start', 'stop']);
    expect(worker.state.terminated).toBe(true);
    expect(stopped()).toBeGreaterThan(0);
    expect(resets).toBe(1);
  });

  test('un worker qui refuse de démarrer ⇒ la capture ne s’ouvre pas, pas de demi-émission', async () => {
    const { stream } = mic();
    const worker = fakeWorker({ startError: true });
    await expect(createTalkieCapture(withWorker({ getUserMedia: async () => stream }, worker.factory))({ onFrame: () => undefined })).rejects.toBeInstanceOf(Error);
  });

  test('le fil principal suffit : la capture n’utilise pas le worker', async () => {
    const { stream } = mic();
    const worker = fakeWorker();
    const MainProcessor = function MainProcessor() {
      return { readable: new ReadableStream({ pull: () => undefined }) };
    } as unknown as NonNullable<TalkieEncoderEnv['MediaStreamTrackProcessor']>;
    const MainEncoder = function MainEncoder() {
      const encoder = { state: 'unconfigured', configure: () => void (encoder.state = 'configured'), encode: () => undefined, flush: async () => undefined, close: () => void (encoder.state = 'closed') };
      return encoder;
    } as unknown as NonNullable<TalkieEncoderEnv['AudioEncoder']>;
    const capture = await createTalkieCapture(
      withWorker({ AudioEncoder: MainEncoder, MediaStreamTrackProcessor: MainProcessor, getUserMedia: async () => stream }, worker.factory),
      { meter: { push: () => undefined, reset: () => undefined } },
    )({ onFrame: () => undefined });
    expect(worker.calls()).toBe(0);
    await capture.stop();
    expect(worker.calls()).toBe(0);
  });
});

describe('le contrat ne change pas pour Safari (#16699)', () => {
  test('l’émission web reste aac-adts, le seul encodage relayé : pas de second encodage', () => {
    expect(TALKIE_WEB_CODEC).toBe('aac-adts');
    expect(TALKIE_CODECS).toEqual(['aac-adts']);
    expect(TALKIE_CODECS).toContain(TALKIE_WEB_CODEC);
  });
});
