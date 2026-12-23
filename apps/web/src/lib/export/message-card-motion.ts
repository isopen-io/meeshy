import { yieldToMain } from '@/lib/view/yield-to-main';

import { encodeGif, quantize, type GifFrame } from './gif-encoder';
import { layoutMessageCard, type CardLayout, type MessageCardInput } from './message-card-layout';
import { videoAt } from './message-card-media-load';
import { GIF_FPS, pickRecorderType } from './message-card-output';
import { loadCardFonts, paintMessageCard, strokeFloorAt, type CardSource } from './message-card-paint';
import { SCROLL_FPS, scrollOffsetAt, type ScrollPlan } from './message-card-scroll';
import { measuredInput } from './message-card-sticker';
import { templateOf, type MessageCardTemplate } from './message-card-templates';

/**
 * **« IMAGER » EN GIF OU EN VIDÉO** (#8693, #26086) — entièrement dans le
 * navigateur : la MÊME peinture que l'image (`message-card-paint.ts`), image
 * après image, pendant que le média joue.
 *
 *  - VIDÉO : le canvas est filmé (`captureStream`) et enregistré
 *    (`MediaRecorder`, MP4 quand le navigateur sait l'écrire, WebM sinon). UN
 *    moteur pour tout ce qui bouge sur la carte : l'extrait d'un son ou d'une
 *    vidéo jointe, le texte qui défile, la vidéo choisie en fond — ensemble s'il
 *    le faut, et le son de l'extrait est toujours dans le fichier.
 *  - GIF : une vidéo, à dix images par seconde et 480 px de large, encodée au fil
 *    de l'eau par `gif-encoder.ts`. Jamais pour un son.
 *  - APERÇU : `playCardClip` joue l'extrait choisi dans un canvas, son compris.
 *
 * Tout ce qui manque (enregistreur absent, média illisible, contexte refusé)
 * rend `null`, comme une annulation : la feuille sait laquelle des deux.
 */

export type MotionTrack = {
  /** L'URL (blob) du média temporel — la vidéo jointe ou l'audio. */
  readonly url: string;
  readonly kind: 'video' | 'audio';
  /** Le rang de la vidéo dans `input.media` — elle y remplace son image d'attente. */
  readonly index: number | null;
};

/** Le passage joué, en millisecondes. */
export type MotionWindow = { readonly startMs: number; readonly durationMs: number };

type MotionEnvironment = {
  readonly doc: Document;
  readonly requestFrame: (callback: () => void) => void;
  readonly MediaRecorder: typeof MediaRecorder | undefined;
  readonly AudioContext: typeof AudioContext | undefined;
};

export const browserMotionEnvironment = (): MotionEnvironment => ({
  doc: document,
  requestFrame: (callback) => {
    requestAnimationFrame(() => callback());
  },
  MediaRecorder: typeof MediaRecorder === 'undefined' ? undefined : MediaRecorder,
  AudioContext: typeof AudioContext === 'undefined' ? undefined : AudioContext,
});

type Stage = { readonly canvas: HTMLCanvasElement; readonly ctx: CanvasRenderingContext2D; readonly layout: CardLayout; readonly template: MessageCardTemplate; readonly scale: number };

/** La mise en page lit les dimensions sur les MÊMES pixels que l'image fixe (`measuredInput`) : un sticker s'y reconnaît et s'y pose ajusté pareil. */
async function stageOf(input: MessageCardInput, sources: readonly (CardSource | null)[], doc: Document, width: number | null, onto?: HTMLCanvasElement): Promise<Stage | null> {
  const template = templateOf(input.template);
  await loadCardFonts(template, doc.fonts);
  const canvas = onto ?? doc.createElement('canvas');
  /* Le GIF relit chaque image (`getImageData`) : le contexte le sait d'avance, et garde ses pixels côté processeur. */
  const ctx = canvas.getContext('2d', { willReadFrequently: width !== null && onto === undefined });
  if (ctx === null) return null;
  const layout = layoutMessageCard(measuredInput(input, sources), (text, font) => {
    ctx.font = font;
    return ctx.measureText(text).width;
  });
  const scale = width === null ? 1 : width / layout.width;
  canvas.width = Math.max(2, Math.round((layout.width * scale) / 2) * 2);
  canvas.height = Math.max(2, Math.round(((layout.viewportHeight ?? layout.height) * scale) / 2) * 2);
  return { canvas, ctx, layout, template, scale };
}

type Frame = { readonly sources: Sources; readonly progress: number | null; readonly scrollOffset?: number };
type Sources = readonly (CardSource | null)[];

function paintFrame(stage: Stage, { sources, progress, scrollOffset }: Frame): void {
  stage.ctx.setTransform(stage.scale, 0, 0, stage.scale, 0, 0);
  paintMessageCard(stage.ctx, stage.layout, stage.template, {
    sources,
    ...(progress === null ? {} : { progress }),
    ...(scrollOffset === undefined ? {} : { scrollOffset }),
    strokeFloor: strokeFloorAt(stage.scale),
  });
}

const withSource = (sources: Sources, index: number | null, source: CardSource): Sources =>
  index === null ? sources : Array.from({ length: Math.max(sources.length, index + 1) }, (_, i) => (i === index ? source : (sources[i] ?? null)));

const READY_TIMEOUT_MS = 8000;

const heard = (target: EventTarget, event: string): Promise<void> =>
  new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      target.removeEventListener(event, done);
      resolve();
    };
    const timer = setTimeout(done, READY_TIMEOUT_MS);
    target.addEventListener(event, done);
  });

async function audioAt(url: string, doc: Document, at: number): Promise<HTMLAudioElement> {
  const audio = doc.createElement('audio');
  audio.preload = 'auto';
  const known = heard(audio, 'loadedmetadata');
  audio.src = url;
  audio.load();
  await known;
  if (at > 0) {
    const seeked = heard(audio, 'seeked');
    audio.currentTime = at;
    await seeked;
  }
  return audio;
}

type Player = { readonly element: HTMLMediaElement; readonly sources: Sources };

/** Le média prêt au début de l'extrait, et les pixels de la carte où une vidéo a pris la place de son image d'attente. */
async function playerOf(track: MotionTrack, sources: Sources, startMs: number, doc: Document): Promise<Player | null> {
  if (track.kind === 'audio') return { element: await audioAt(track.url, doc, startMs / 1000), sources };
  const video = await videoAt(track.url, doc, startMs / 1000);
  return video === null ? null : { element: video, sources: withSource(sources, track.index, video) };
}

/** Le retard qu'on tolère à un média qui peine avant de clore sans lui. */
const STALL_MS = 5000;

/**
 * La position de l'extrait, `[0, durationMs]`, lue sur le MÉDIA : l'onde, l'image
 * et le son avancent ensemble même quand l'appareil peine.
 */
const playedMs = (element: HTMLMediaElement, { startMs, durationMs }: MotionWindow): number =>
  element.ended ? durationMs : Math.min(durationMs, Math.max(0, element.currentTime * 1000 - startMs));

/** La vidéo de la carte, son compris — `null` si le navigateur ne sait pas enregistrer, ou si `signal` l'annule. */
export async function recordCardVideo(params: {
  readonly input: MessageCardInput;
  readonly sources: Sources;
  /** Le son ou la vidéo de la carte, et le passage à jouer — `null` : la carte n'en joue aucun. */
  readonly clip: { readonly track: MotionTrack; readonly window: MotionWindow } | null;
  /** Le défilement — `null` : la carte tient dans son format. */
  readonly plan: ScrollPlan | null;
  readonly durationMs: number;
  /** L'URL de la vidéo choisie en fond, peinte au rang `input.media.length` — en boucle, muette. */
  readonly backdropVideoUrl: string | null;
  readonly onProgress?: (progress: number) => void;
  readonly signal?: AbortSignal;
  readonly env?: MotionEnvironment;
}): Promise<Blob | null> {
  const env = params.env ?? browserMotionEnvironment();
  const { clip, plan, signal } = params;
  const aborted = () => signal?.aborted === true;
  const Recorder = env.MediaRecorder;
  if (Recorder === undefined) return null;
  const type = pickRecorderType((candidate) => Recorder.isTypeSupported(candidate));
  if (type === null) return null;
  const input: MessageCardInput = plan === null ? params.input : { ...params.input, unbounded: true };
  const stage = await stageOf(input, params.sources, env.doc, null);
  if (stage === null || typeof stage.canvas.captureStream !== 'function') return null;
  const player = clip === null ? null : await playerOf(clip.track, params.sources, clip.window.startMs, env.doc);
  if (clip !== null && player === null) return null;
  const behind = params.backdropVideoUrl === null ? null : await videoAt(params.backdropVideoUrl, env.doc, 0);
  const placed = player?.sources ?? params.sources;
  const sources = behind === null ? placed : withSource(placed, (input.media ?? []).length, behind);
  if (aborted()) return null;

  const stream = stage.canvas.captureStream(plan === null ? CLIP_FPS : SCROLL_FPS);
  const audio = player === null || env.AudioContext === undefined ? null : new env.AudioContext();
  if (audio !== null && player !== null) {
    const destination = audio.createMediaStreamDestination();
    audio.createMediaElementSource(player.element).connect(destination);
    for (const track of destination.stream.getAudioTracks()) stream.addTrack(track);
    await audio.resume().catch(() => undefined);
  }
  if (player !== null) player.element.muted = audio === null;
  const release = async () => {
    player?.element.pause();
    behind?.pause();
    for (const track of stream.getTracks()) track.stop();
    await audio?.close().catch(() => undefined);
  };

  const chunks: Blob[] = [];
  const recorder = new Recorder(stream, { mimeType: type });
  recorder.ondataavailable = (event) => {
    if (event.data.size > 0) chunks.push(event.data);
  };
  const stopped = new Promise<void>((resolve) => {
    recorder.onstop = () => resolve();
  });
  const paint = (elapsedMs: number) =>
    paintFrame(stage, {
      sources,
      progress: clip === null || player === null ? null : playedMs(player.element, clip.window) / clip.window.durationMs,
      ...(plan === null ? {} : { scrollOffset: scrollOffsetAt(plan, elapsedMs / 1000) }),
    });
  paint(0);
  if (behind !== null) {
    behind.loop = true;
    await behind.play().catch(() => undefined);
  }
  const playing = player === null || (await player.element.play().then(
    () => true,
    () => false,
  ));
  if (!playing) {
    await release();
    return null;
  }
  recorder.start(250);
  const started = performance.now();
  await new Promise<void>((resolve) => {
    let over = false;
    const finish = () => {
      over = true;
      player?.element.removeEventListener('timeupdate', step);
      resolve();
    };
    const step = () => {
      if (over) return;
      const elapsed = performance.now() - started;
      const played = clip === null || player === null ? 0 : playedMs(player.element, clip.window);
      const clipOver = clip === null || played >= clip.window.durationMs || elapsed > clip.window.durationMs + STALL_MS;
      if (clipOver) player?.element.pause();
      paint(elapsed);
      /* Le son commande tant qu'il dure ; le défilement ou le fond peuvent aller plus loin que lui. */
      const longest = clip !== null && params.durationMs <= clip.window.durationMs;
      params.onProgress?.(Math.min(1, longest ? played / clip.window.durationMs : elapsed / params.durationMs));
      if (aborted() || (clipOver && (longest || elapsed >= params.durationMs))) finish();
    };
    const loop = () => {
      step();
      if (!over) env.requestFrame(loop);
    };
    /* Un onglet caché suspend ses images : l'horloge du média referme quand même l'extrait à l'heure. */
    player?.element.addEventListener('timeupdate', step);
    signal?.addEventListener('abort', finish, { once: true });
    env.requestFrame(loop);
  });
  player?.element.pause();
  recorder.stop();
  await stopped;
  await release();
  return aborted() || chunks.length === 0 ? null : new Blob(chunks, { type: type.split(';')[0] ?? type });
}

/** Joue l'extrait dans le canvas de l'aperçu, son compris. Rend la main à la fin du passage ou à l'arrêt ; `false` : rien n'a joué. */
export async function playCardClip(params: {
  readonly canvas: HTMLCanvasElement;
  readonly width: number;
  readonly input: MessageCardInput;
  readonly sources: Sources;
  readonly track: MotionTrack;
  readonly window: MotionWindow;
  readonly signal: AbortSignal;
  readonly onShown: () => void;
  readonly env?: Pick<MotionEnvironment, 'doc' | 'requestFrame'>;
}): Promise<boolean> {
  const env = params.env ?? browserMotionEnvironment();
  const { signal, window: clip } = params;
  const player = await playerOf(params.track, params.sources, clip.startMs, env.doc);
  const stage = player === null ? null : await stageOf(params.input, params.sources, env.doc, params.width, params.canvas);
  if (player === null || stage === null || signal.aborted) return false;
  const paint = () => paintFrame(stage, { sources: player.sources, progress: playedMs(player.element, clip) / clip.durationMs });
  player.element.muted = false;
  const playing = await player.element.play().then(
    () => true,
    () => false,
  );
  if (!playing || signal.aborted) {
    player.element.pause();
    return false;
  }
  paint();
  params.onShown();
  await new Promise<void>((resolve) => {
    const loop = () => {
      if (signal.aborted || playedMs(player.element, clip) >= clip.durationMs) {
        resolve();
        return;
      }
      paint();
      env.requestFrame(loop);
    };
    signal.addEventListener('abort', () => resolve(), { once: true });
    env.requestFrame(loop);
  });
  player.element.pause();
  player.element.removeAttribute('src');
  return true;
}

const CLIP_FPS = 30;
const GIF_WIDTH = 480;

/** Le GIF de la carte d'une vidéo — dix images par seconde, en boucle, écrit image après image. */
export async function recordCardGif(params: {
  readonly input: MessageCardInput;
  readonly sources: readonly (CardSource | null)[];
  readonly track: MotionTrack;
  readonly durationMs: number;
  /** Le départ de la fenêtre exportée dans la vidéo (#22984) ; 0 par défaut. */
  readonly startMs?: number;
  readonly onProgress?: (progress: number) => void;
  readonly signal?: AbortSignal;
  readonly env?: Pick<MotionEnvironment, 'doc'>;
  /** Rend la main au fil entre deux images — l'interface reste vivante pendant l'encodage. */
  readonly yieldFrame?: () => Promise<void>;
}): Promise<Blob | null> {
  const doc = params.env?.doc ?? document;
  if (params.track.kind !== 'video') return null;
  const stage = await stageOf(params.input, params.sources, doc, GIF_WIDTH);
  if (stage === null) return null;
  const startMs = Number.isFinite(params.startMs) ? Math.max(0, params.startMs ?? 0) : 0;
  const video = await videoAt(params.track.url, doc, startMs / 1000);
  if (video === null) return null;
  const sources = withSource(params.sources, params.track.index, video);
  const count = Math.max(1, Math.floor((params.durationMs / 1000) * GIF_FPS));
  const yieldFrame = params.yieldFrame ?? yieldToMain;
  async function* frames(shown: HTMLVideoElement, on: Stage): AsyncGenerator<GifFrame> {
    for (let i = 0; i < count && params.signal?.aborted !== true; i += 1) {
      const seeked = new Promise<void>((resolve) => {
        const done = () => resolve();
        shown.addEventListener('seeked', done, { once: true });
        setTimeout(done, 1500);
      });
      shown.currentTime = (startMs + (i * 1000) / GIF_FPS) / 1000;
      await seeked;
      paintFrame(on, { sources, progress: (i + 1) / count });
      const { data } = on.ctx.getImageData(0, 0, on.canvas.width, on.canvas.height);
      yield { indices: quantize(data, on.canvas.width, on.canvas.height), delayMs: 1000 / GIF_FPS };
      params.onProgress?.((i + 1) / count);
      await yieldFrame();
    }
  }
  const gif = await encodeGif(stage.canvas.width, stage.canvas.height, frames(video, stage));
  return params.signal?.aborted === true ? null : new Blob([gif], { type: 'image/gif' });
}
