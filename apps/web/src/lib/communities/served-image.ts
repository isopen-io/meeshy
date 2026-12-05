export type ServedImageSwap = {
  readonly src: string;
  readonly preview: string;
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
  if (signal.aborted) {
    revoke(preview);
    return false;
  }
  apply();
  revoke(preview);
  return true;
}
