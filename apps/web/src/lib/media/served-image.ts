import { mediaImageCrossOrigin } from '@/lib/net/api-runtime-cache';

export type ServedImageDecode = (src: string) => Promise<void>;

export type ServedImageSwap = {
  readonly src: string;
  /** Absente : l'adresse locale est tenue ailleurs (`useImagesInFlight`), rien à rendre ici. */
  readonly preview?: string;
  readonly signal?: AbortSignal;
  /** Une bannière ou un sticker : son `<img>` ne demande pas le mode `cors` d'un visage. */
  readonly isPlain?: boolean;
  readonly apply: () => void;
  readonly decode?: ServedImageDecode;
  readonly revoke?: (url: string) => void;
  readonly patienceMs?: number;
};

/** Une image servie qui n'arrive pas ne retient pas l'aperçu au-delà : il céderait la place à une image qui se charge, comme avant. */
const SERVED_IMAGE_PATIENCE_MS = 10_000;

/** Le mode de l'`<img>` qui la peindra (`avatar-face.tsx` pour un visage) : dans un autre, le navigateur redemanderait l'image déjà décodée. */
const decoderFor = (isPlain: boolean): ServedImageDecode => async (src) => {
  const image = new Image();
  const crossOrigin = isPlain ? undefined : mediaImageCrossOrigin(src);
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
  isPlain = false,
  apply,
  decode = decoderFor(isPlain),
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
