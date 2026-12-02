import { cameraVideoMime } from '@/lib/stories/studio-quick-capture';

/**
 * **L'ASSEMBLAGE DES SEGMENTS, DANS LE NAVIGATEUR** (#10312) — deux films de
 * `MediaRecorder` ne se concatènent pas octet à octet (chacun porte son
 * en-tête). Les segments sont donc rejoués l'un après l'autre dans une toile
 * filmée, leur son passant par un graphe audio qui ne sort jamais au
 * haut-parleur. `null` : le navigateur n'en est pas capable — l'appelant pose
 * alors le dernier segment plutôt que de perdre la prise.
 *
 * Le moteur RÉEL n'est appelé par aucun témoin : ils injectent `assemble`.
 */
export async function assembleTakes(files: readonly File[]): Promise<File | null> {
  if (typeof document === 'undefined' || typeof MediaRecorder === 'undefined' || typeof AudioContext === 'undefined') return null;
  const video = document.createElement('video');
  video.playsInline = true;
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (context === null || typeof canvas.captureStream !== 'function') return null;
  const audio = new AudioContext();
  try {
    const sound = audio.createMediaStreamDestination();
    audio.createMediaElementSource(video).connect(sound);
    const output = canvas.captureStream(30);
    sound.stream.getAudioTracks().forEach((track) => output.addTrack(track));
    const mimeType = typeof MediaRecorder.isTypeSupported === 'function' ? cameraVideoMime((type) => MediaRecorder.isTypeSupported(type)) : undefined;
    const recorder = new MediaRecorder(output, mimeType !== undefined ? { mimeType } : undefined);
    const chunks: Blob[] = [];
    recorder.addEventListener('dataavailable', (event) => {
      if (event.data.size > 0) chunks.push(event.data);
    });
    const stopped = new Promise<void>((resolve) => recorder.addEventListener('stop', () => resolve(), { once: true }));
    let started = false;
    const start = () => {
      if (started) return;
      started = true;
      recorder.start();
    };
    for (const [index, file] of files.entries()) {
      const played = await playInto({ video, canvas, context, file, sizes: index === 0, onFirstFrame: start });
      if (!played) break;
    }
    if (!started) return null;
    recorder.stop();
    await stopped;
    output.getTracks().forEach((track) => track.stop());
    const type = (recorder.mimeType || 'video/webm').split(';')[0] ?? 'video/webm';
    const blob = new Blob(chunks, { type });
    return blob.size === 0 ? null : new File([blob], `video-${Date.now()}.${type === 'video/mp4' ? 'mp4' : 'webm'}`, { type });
  } catch {
    return null;
  } finally {
    void audio.close().catch(() => undefined);
  }
}

async function playInto({
  video,
  canvas,
  context,
  file,
  sizes,
  onFirstFrame,
}: {
  readonly video: HTMLVideoElement;
  readonly canvas: HTMLCanvasElement;
  readonly context: CanvasRenderingContext2D;
  readonly file: File;
  /** Le premier segment donne sa taille à la toile ; les suivants s'y peignent. */
  readonly sizes: boolean;
  readonly onFirstFrame: () => void;
}): Promise<boolean> {
  const url = URL.createObjectURL(file);
  let frame = 0;
  try {
    video.src = url;
    const loaded = await new Promise<boolean>((resolve) => {
      video.addEventListener('loadeddata', () => resolve(true), { once: true });
      video.addEventListener('error', () => resolve(false), { once: true });
    });
    if (!loaded || video.videoWidth === 0) return false;
    if (sizes) {
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
    }
    const draw = () => {
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      frame = requestAnimationFrame(draw);
    };
    draw();
    onFirstFrame();
    const ended = new Promise<void>((resolve) => video.addEventListener('ended', () => resolve(), { once: true }));
    await video.play();
    await ended;
    return true;
  } catch {
    return false;
  } finally {
    cancelAnimationFrame(frame);
    URL.revokeObjectURL(url);
  }
}
