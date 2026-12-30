import { describe, expect, test } from 'bun:test';

import { encodeGif, quantize } from './gif-encoder';
import type { MessageCardInput } from './message-card-layout';
import { playCardClip, recordCardGif, recordCardVideo } from './message-card-motion';

const input: MessageCardInput = {
  quoted: null,
  reply: { author: 'Jacques', text: 'Regarde' },
  handle: 'jacques',
  template: 'aurore.rond.orbite',
  media: [{ kind: 'video', width: 16, height: 9 }],
};

const unusedDocument = { createElement: () => ({ getContext: () => null }) } as unknown as Document;

describe('l’export animé — ce qui manque rend null, jamais une exception', () => {
  test('sans enregistreur, pas de vidéo', async () => {
    const blob = await recordCardVideo({
      input,
      sources: [null],
      clip: { track: { url: 'blob:v', kind: 'video', index: 0 }, window: { startMs: 0, durationMs: 1000 } },
      plan: null,
      backdropVideoUrl: null,
      durationMs: 1000,
      env: { doc: unusedDocument, requestFrame: () => undefined, MediaRecorder: undefined, AudioContext: undefined },
    });
    expect(blob).toBeNull();
  });

  test('un enregistreur qui ne sait écrire aucun conteneur ne filme rien', async () => {
    const Recorder = { isTypeSupported: () => false } as unknown as typeof MediaRecorder;
    const blob = await recordCardVideo({
      input,
      sources: [null],
      clip: { track: { url: 'blob:v', kind: 'video', index: 0 }, window: { startMs: 0, durationMs: 1000 } },
      plan: null,
      backdropVideoUrl: null,
      durationMs: 1000,
      env: { doc: unusedDocument, requestFrame: () => undefined, MediaRecorder: Recorder, AudioContext: undefined },
    });
    expect(blob).toBeNull();
  });

  test('sans enregistreur, ni défilement ni fond vidéo ne se filment (#18671)', async () => {
    const blob = await recordCardVideo({
      input,
      sources: [null],
      clip: null,
      plan: { travel: 540, scrollDuration: 10, duration: 13.5 },
      durationMs: 13_500,
      backdropVideoUrl: null,
      env: { doc: unusedDocument, requestFrame: () => undefined, MediaRecorder: undefined, AudioContext: undefined },
    });
    expect(blob).toBeNull();
  });

  test('un GIF ne se fait jamais d’un audio', async () => {
    const blob = await recordCardGif({ input, sources: [null], track: { url: 'blob:a', kind: 'audio', index: null }, durationMs: 1000, env: { doc: unusedDocument } });
    expect(blob).toBeNull();
  });

  test('un canvas refusé ne donne pas de GIF', async () => {
    const blob = await recordCardGif({ input, sources: [null], track: { url: 'blob:v', kind: 'video', index: 0 }, durationMs: 1000, env: { doc: unusedDocument } });
    expect(blob).toBeNull();
  });
});

class FakeVideo extends EventTarget {
  muted = false;
  playsInline = false;
  preload = '';
  src = '';
  videoWidth = 16;
  videoHeight = 9;
  load(): void {
    queueMicrotask(() => this.dispatchEvent(new Event('loadeddata')));
  }
  seeks: number[] = [];
  set currentTime(seconds: number) {
    this.seeks.push(seconds);
    queueMicrotask(() => this.dispatchEvent(new Event('seeked')));
  }
}

const recordingDocument = (calls: string[]): Document => {
  const gradient = { addColorStop: () => undefined };
  const ctx = new Proxy(
    {
      measureText: (text: string) => ({ width: text.length * 18 }),
      createLinearGradient: () => gradient,
      createRadialGradient: () => gradient,
      getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      drawImage: (source: { readonly id?: string }) => void calls.push(`draw:${source.id ?? '?'}`),
      clip: () => void calls.push('clip'),
    } as Record<string, unknown>,
    { get: (target, key: string) => (key in target ? target[key] : () => undefined), set: () => true },
  );
  const canvas = { width: 0, height: 0, getContext: () => ctx };
  return { createElement: (tag: string) => (tag === 'video' ? new FakeVideo() : canvas) } as unknown as Document;
};

describe('l’export animé pose un sticker comme l’image fixe', () => {
  test('un PNG sans dimensions déclarées, reconnu sticker sur ses pixels, se peint ajusté — sans clip', async () => {
    const calls: string[] = [];
    const sticker: MessageCardInput = { ...input, media: [{ kind: 'image', width: 0, height: 0, mimeType: 'image/png' }] };
    const pixels = { id: 'sticker', width: 400, height: 200, naturalWidth: 400, naturalHeight: 200 } as unknown as HTMLImageElement;
    const blob = await recordCardGif({
      input: sticker,
      sources: [pixels],
      track: { url: 'blob:v', kind: 'video', index: null },
      durationMs: 100,
      env: { doc: recordingDocument(calls) },
      yieldFrame: () => Promise.resolve(),
    });
    expect(blob).not.toBeNull();
    const drawn = calls.indexOf('draw:sticker');
    expect(drawn).toBeGreaterThan(-1);
    expect(calls[drawn - 1]).not.toBe('clip');
  });
});

describe('le GIF d’une vidéo part de la fenêtre choisie (#22984)', () => {
  const seeksOf = async (startMs: number | undefined) => {
    const videos: FakeVideo[] = [];
    const doc = recordingDocument([]);
    const create = doc.createElement.bind(doc);
    const watching = {
      createElement: (tag: string) => {
        const element = create(tag);
        if (element instanceof FakeVideo) videos.push(element);
        return element;
      },
    } as unknown as Document;
    await recordCardGif({
      input,
      sources: [null],
      track: { url: 'blob:v', kind: 'video', index: 0 },
      durationMs: 300,
      ...(startMs === undefined ? {} : { startMs }),
      env: { doc: watching },
      yieldFrame: () => Promise.resolve(),
    });
    return videos[0]?.seeks ?? [];
  };

  test('sans départ, les images se lisent depuis le début', async () => {
    expect(await seeksOf(undefined)).toEqual([0, 0, 0.1, 0.2]);
  });

  test('avec un départ, les trois images se lisent à partir de lui', async () => {
    expect(await seeksOf(4200)).toEqual([4.2, 4.2, 4.3, 4.4]);
  });
});

/** Un média qui joue à l'horloge du banc : chaque image demandée l'avance d'une fraction de seconde. */
class PlayingMedia extends EventTarget {
  muted = false;
  loop = false;
  playsInline = false;
  preload = '';
  src = '';
  videoWidth = 16;
  videoHeight = 9;
  ended = false;
  playing = false;
  at = 0;
  constructor(readonly tag: string) {
    super();
  }
  load(): void {
    queueMicrotask(() => {
      this.dispatchEvent(new Event('loadedmetadata'));
      this.dispatchEvent(new Event('loadeddata'));
    });
  }
  get currentTime(): number {
    return this.at;
  }
  set currentTime(seconds: number) {
    this.at = seconds;
    queueMicrotask(() => this.dispatchEvent(new Event('seeked')));
  }
  async play(): Promise<void> {
    this.playing = true;
  }
  pause(): void {
    this.playing = false;
  }
  removeAttribute(): void {
    this.src = '';
  }
}

const STEP_S = 0.25;

/** Un navigateur qui enregistre : ses médias avancent d'un pas par image, et le micro virtuel dit s'il est branché. */
function studio(options: { readonly beforeFrame?: (count: number) => void } = {}) {
  const media: PlayingMedia[] = [];
  const heard: string[] = [];
  const base = recordingDocument([]);
  const doc = {
    createElement: (tag: string) => {
      if (tag !== 'video' && tag !== 'audio') return Object.assign(base.createElement(tag), { captureStream: () => ({ getTracks: () => [], addTrack: () => void heard.push('track') }) });
      const element = new PlayingMedia(tag);
      media.push(element);
      return element;
    },
  } as unknown as Document;
  class Recorder {
    static isTypeSupported = () => true;
    ondataavailable: ((event: { data: Blob }) => void) | null = null;
    onstop: (() => void) | null = null;
    start(): void {}
    stop(): void {
      this.ondataavailable?.({ data: new Blob(['film']) });
      this.onstop?.();
    }
  }
  class Audio {
    createMediaStreamDestination = () => ({ stream: { getAudioTracks: () => [{}] } });
    createMediaElementSource = (element: PlayingMedia) => ({ connect: () => void heard.push(element.src) });
    resume = async () => undefined;
    close = async () => undefined;
  }
  const state = { frames: 0 };
  const env = {
    doc,
    requestFrame: (callback: () => void) => {
      state.frames += 1;
      if (state.frames > 500) throw new Error('l’enregistrement ne finit pas');
      options.beforeFrame?.(state.frames);
      for (const element of media) if (element.playing) element.at += STEP_S;
      queueMicrotask(callback);
    },
    MediaRecorder: Recorder as unknown as typeof MediaRecorder,
    AudioContext: Audio as unknown as typeof AudioContext,
  };
  return { env, media, heard, state };
}

const still = { width: 16, height: 9 } as unknown as HTMLImageElement;

describe('la vidéo d’un extrait (#26086)', () => {
  test('un passage au milieu d’un long son : il part de là, s’arrête là, et son audio est dans le fichier', async () => {
    const { env, media, heard } = studio();
    const progress: number[] = [];
    const blob = await recordCardVideo({
      input: { ...input, media: [{ kind: 'audio', durationMs: 180_000, name: 'note', peaks: [1] }] },
      sources: [null],
      clip: { track: { url: 'blob:son', kind: 'audio', index: null }, window: { startMs: 60_000, durationMs: 5000 } },
      plan: null,
      backdropVideoUrl: null,
      durationMs: 5000,
      onProgress: (value) => progress.push(value),
      env,
    });
    expect(blob).not.toBeNull();
    expect(media.map((element) => [element.tag, element.at])).toEqual([['audio', 65]]);
    expect(heard).toEqual(['blob:son', 'track']);
    expect(progress.at(-1)).toBe(1);
    expect(progress.every((value, i) => value >= (progress[i - 1] ?? 0))).toBe(true);
  });

  test('un son sur une vidéo choisie en fond : le fond boucle, muet ; le son, lui, s’entend', async () => {
    const { env, media, heard } = studio();
    await recordCardVideo({
      input: { ...input, media: [{ kind: 'audio', durationMs: 2000, name: 'note', peaks: [1] }], chosenBackdrop: { video: true, veil: 0.4 } },
      sources: [null, still],
      clip: { track: { url: 'blob:son', kind: 'audio', index: null }, window: { startMs: 0, durationMs: 2000 } },
      plan: null,
      backdropVideoUrl: 'blob:fond',
      durationMs: 2000,
      env,
    });
    const behind = media.find((element) => element.tag === 'video');
    expect([behind?.loop, behind?.muted, behind?.playing]).toEqual([true, true, false]);
    expect(heard).toEqual(['blob:son', 'track']);
  });

  test('annulé, il s’arrête et ne livre rien', async () => {
    const controller = new AbortController();
    const { env, media, state } = studio({ beforeFrame: (count) => (count === 4 ? controller.abort() : undefined) });
    const blob = await recordCardVideo({
      input,
      sources: [null],
      clip: { track: { url: 'blob:v', kind: 'video', index: 0 }, window: { startMs: 0, durationMs: 60_000 } },
      plan: null,
      backdropVideoUrl: null,
      durationMs: 60_000,
      signal: controller.signal,
      env,
    });
    expect(blob).toBeNull();
    expect(state.frames).toBeLessThan(8);
    expect(media.every((element) => !element.playing)).toBe(true);
  });

  test('un média qui refuse de jouer ne donne pas un film muet et figé', async () => {
    const { env } = studio();
    const refusing = { ...env, doc: { createElement: (tag: string) => Object.assign(env.doc.createElement(tag), tag === 'video' ? { play: () => Promise.reject(new Error('refusé')) } : {}) } as unknown as Document };
    expect(
      await recordCardVideo({ input, sources: [null], clip: { track: { url: 'blob:v', kind: 'video', index: 0 }, window: { startMs: 0, durationMs: 1000 } }, plan: null, backdropVideoUrl: null, durationMs: 1000, env: refusing }),
    ).toBeNull();
  });
});

describe('un GIF s’annule en route', () => {
  test('aucune image de plus après l’annulation, et rien n’est livré', async () => {
    const controller = new AbortController();
    const progress: number[] = [];
    const blob = await recordCardGif({
      input,
      sources: [null],
      track: { url: 'blob:v', kind: 'video', index: 0 },
      durationMs: 6000,
      onProgress: (value) => {
        progress.push(value);
        if (progress.length === 3) controller.abort();
      },
      signal: controller.signal,
      env: { doc: recordingDocument([]) },
      yieldFrame: () => Promise.resolve(),
    });
    expect(blob).toBeNull();
    expect(progress).toHaveLength(3);
  });
});

describe('le GIF réussi annonce sa progression image par image (#8706)', () => {
  test('onProgress croît jusqu’à 1, et un GIF est livré', async () => {
    const progress: number[] = [];
    const blob = await recordCardGif({
      input,
      sources: [null],
      track: { url: 'blob:v', kind: 'video', index: 0 },
      durationMs: 400,
      onProgress: (value) => progress.push(value),
      env: { doc: recordingDocument([]) },
      yieldFrame: () => Promise.resolve(),
    });
    expect(blob).not.toBeNull();
    expect(blob?.type).toBe('image/gif');
    expect(progress).toEqual([0.25, 0.5, 0.75, 1]);
    expect(progress.every((value, i) => value >= (progress[i - 1] ?? 0))).toBe(true);
  });
});

/**
 * LA PORTE WORKER DU GIF (#8706) — `gifWorker` est la fabrique du Worker
 * injectable : `() => { post, listen, terminate }`. Protocole, image par
 * image : `{ kind: 'begin', width, height }`, puis `{ kind: 'frame', index,
 * rgba, delayMs }` (RVBA transféré), puis `{ kind: 'finish' }` ; réponses :
 * `{ kind: 'progress', index }` par accusé, `{ kind: 'done', bytes }` à la
 * fin. Sans cette porte, `recordCardGif` encode sur le fil principal.
 */
type GifWorkerMessage = {
  readonly kind: string;
  readonly index?: number;
  readonly rgba?: Uint8Array;
  readonly delayMs?: number;
  readonly width?: number;
  readonly height?: number;
};

type GifWorkerReply = { readonly kind: string; readonly index?: number; readonly bytes?: Uint8Array<ArrayBuffer> };

type FakeGifWorker = {
  readonly posts: GifWorkerMessage[];
  readonly transfers: Array<readonly Transferable[]>;
  readonly frames: { readonly rgba: Uint8Array; readonly delayMs: number }[];
  terminated: number;
  readonly port: {
    readonly post: (message: GifWorkerMessage, transfer: readonly Transferable[]) => void;
    readonly listen: (handler: (reply: GifWorkerReply) => void) => void;
    readonly terminate: () => void;
  };
};

/** Un Worker simulé : il accuse chaque image, et n’assemble le GIF qu’à `finish`. */
const fakeGifWorker = (): FakeGifWorker => {
  let handler: (reply: GifWorkerReply) => void = () => undefined;
  const state: FakeGifWorker = {
    posts: [],
    transfers: [],
    frames: [],
    terminated: 0,
    port: {
      post: (message, transfer) => {
        state.posts.push(message);
        state.transfers.push(transfer);
        if (message.kind === 'frame' && message.rgba !== undefined) {
          state.frames.push({ rgba: message.rgba, delayMs: message.delayMs ?? 100 });
          const index = message.index ?? 0;
          queueMicrotask(() => handler({ kind: 'progress', index }));
        }
        if (message.kind === 'finish') {
          const width = state.posts[0]?.width ?? 0;
          const height = state.posts[0]?.height ?? 0;
          void encodeGif(
            width,
            height,
            state.frames.map((frame) => ({ indices: quantize(frame.rgba, width, height), delayMs: frame.delayMs })),
            { pause: () => Promise.resolve() },
          ).then((bytes) => handler({ kind: 'done', bytes }));
        }
      },
      listen: (next) => void (handler = next),
      terminate: () => void (state.terminated += 1),
    },
  };
  return state;
};

const watchingDocument = () => {
  const videos: FakeVideo[] = [];
  const base = recordingDocument([]);
  const create = base.createElement.bind(base);
  const doc = {
    createElement: (tag: string) => {
      const element = create(tag);
      if (element instanceof FakeVideo) videos.push(element);
      return element;
    },
  } as unknown as Document;
  return { doc, videos };
};

describe('le GIF via la porte Worker (#8706)', () => {
  test('les images partent une à une, transférées, et le GIF livré annonce sa progression', async () => {
    const worker = fakeGifWorker();
    const progress: number[] = [];
    const blob = await recordCardGif({
      input,
      sources: [null],
      track: { url: 'blob:v', kind: 'video', index: 0 },
      durationMs: 400,
      onProgress: (value) => progress.push(value),
      env: { doc: watchingDocument().doc },
      yieldFrame: () => Promise.resolve(),
      gifWorker: () => worker.port,
    });
    expect(blob).not.toBeNull();
    expect(blob?.type).toBe('image/gif');
    expect(progress).toEqual([0.25, 0.5, 0.75, 1]);
    expect(worker.posts.map((message) => message.kind)).toEqual(['begin', 'frame', 'frame', 'frame', 'frame', 'finish']);
    expect(worker.posts.filter((message) => message.kind === 'frame').map((message) => message.index)).toEqual([0, 1, 2, 3]);
    /* Chaque image est TRANSFÉRÉE, jamais copiée : son tampon part avec elle. */
    for (const transfer of worker.transfers.filter((_, i) => i > 0 && i < worker.transfers.length - 1)) {
      expect(transfer.some((value) => value instanceof ArrayBuffer)).toBe(true);
    }
  });

  test('annulé via la porte Worker : terminate() appelé, aucun seek de plus, rien livré', async () => {
    const worker = fakeGifWorker();
    const controller = new AbortController();
    const { doc, videos } = watchingDocument();
    const progress: number[] = [];
    const blob = await recordCardGif({
      input,
      sources: [null],
      track: { url: 'blob:v', kind: 'video', index: 0 },
      durationMs: 600,
      onProgress: (value) => {
        progress.push(value);
        if (progress.length === 3) controller.abort();
      },
      signal: controller.signal,
      env: { doc },
      yieldFrame: () => Promise.resolve(),
      gifWorker: () => worker.port,
    });
    expect(blob).toBeNull();
    expect(progress).toHaveLength(3);
    expect(worker.terminated).toBe(1);
    expect(worker.posts.map((message) => message.kind)).toEqual(['begin', 'frame', 'frame', 'frame']);
    /* Un seek initial, puis un par image accusée — jamais le quatrième. */
    expect(videos[0]?.seeks).toEqual([0, 0, 0.1, 0.2]);
  });
});

describe('écouter l’extrait dans l’aperçu', () => {
  test('il joue le passage choisi, son compris, puis se tait', async () => {
    const { env, media } = studio();
    const canvas = env.doc.createElement('canvas') as HTMLCanvasElement;
    const shown: string[] = [];
    const played = await playCardClip({
      canvas,
      width: 540,
      input,
      sources: [null],
      track: { url: 'blob:v', kind: 'video', index: 0 },
      window: { startMs: 3000, durationMs: 1000 },
      signal: new AbortController().signal,
      onShown: () => shown.push('shown'),
      env,
    });
    expect([played, shown]).toEqual([true, ['shown']]);
    expect([media[0]?.at, media[0]?.muted, media[0]?.playing]).toEqual([4, false, false]);
  });
});
