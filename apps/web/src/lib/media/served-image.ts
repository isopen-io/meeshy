import { mediaImageCrossOrigin } from '@/lib/net/api-runtime-cache';

export type ServedImageDecode = (src: string) => Promise<void>;

export type ServedImageSwap = {
  readonly src: string;
  /** Absente : l'adresse locale est tenue ailleurs (`useImagesInFlight`), rien à rendre ici. */
  readonly preview?: string;
  readonly signal?: AbortSignal;
  readonly apply: () => void;
  readonly decode?: ServedImageDecode;
  readonly revoke?: (url: string) => void;
  readonly patienceMs?: number;
};

/** Une image servie qui n'arrive pas ne retient pas l'aperçu au-delà : il céderait la place à une image qui se charge, comme avant. */
const SERVED_IMAGE_PATIENCE_MS = 10_000;

/** Le mode CORS de l'`<img>` d'un visage (`avatar-face.tsx`) : dans un autre mode, le navigateur redemanderait l'image déjà décodée. */
const decodeImage: ServedImageDecode = async (src) => {
  const image = new Image();
  const crossOrigin = mediaImageCrossOrigin(src);
  if (crossOrigin !== undefined) image.crossOrigin = crossOrigin;
  image.src = src;
  await image.decode();
};

async function decodedOrLate(decoding: Promise<void>, patienceMs: number, signal: AbortSignal | undefined): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, patienceMs);
    signal?.addEventListener('abort', () => resolve(), { once: true });
  });
  await Promise.race([decoding.catch(() => undefined), late]);
  clearTimeout(timer);
}

export async function swapPreviewForServed({
  src,
  preview,
  signal,
  apply,
  decode = decodeImage,
  revoke = (url) => URL.revokeObjectURL(url),
  patienceMs = SERVED_IMAGE_PATIENCE_MS,
}: ServedImageSwap): Promise<boolean> {
  await decodedOrLate(decode(src), patienceMs, signal);
  const release = () => {
    if (preview !== undefined) revoke(preview);
  };
  if (signal?.aborted === true) {
    release();
    return false;
  }
  apply();
  release();
  return true;
}
