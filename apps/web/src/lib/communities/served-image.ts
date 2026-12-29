export type ServedImageSwap = {
  readonly src: string;
  /** `null` : l'adresse locale est tenue ailleurs (`useImagesInFlight`), rien à rendre ici. */
  readonly preview: string | null;
  readonly signal: AbortSignal;
  readonly apply: () => void;
  readonly decode?: (src: string) => Promise<void>;
  readonly revoke?: (url: string) => void;
};

const decodeImage = (src: string): Promise<void> => {
  const image = new Image();
  image.src = src;
  return image.decode();
};

export async function swapPreviewForServed({ src, preview, signal, apply, decode = decodeImage, revoke = (url) => URL.revokeObjectURL(url) }: ServedImageSwap): Promise<boolean> {
  await decode(src).catch(() => undefined);
  const release = () => {
    if (preview !== null) revoke(preview);
  };
  if (signal.aborted) {
    release();
    return false;
  }
  apply();
  release();
  return true;
}
