import type { PackAssetRef } from '@meeshy/shared/types/content-pack';

import { apiConfig } from '@/lib/api/config';
import { sharedLottieBytes } from '@/lib/lottie/bytes-cache';
import { lottieBytesLoader, type LottieBytesLoader } from '@/lib/lottie/sources';

/**
 * LE FILM D'UN STICKER PAR RÉFÉRENCE (#26350) — la clé de ses octets dans le
 * cache partagé et leur chargeur, en UN site : la vue qui le peint et le
 * préchauffage qui le lit d'avance trouvent ainsi les mêmes octets, et la vue
 * les lit sans attendre (`sharedLottieBytes.peek`) dès qu'ils sont là.
 */
export type StickerFilm = { readonly key: string; readonly load: LottieBytesLoader };

/** L'origine de la passerelle, qui sert `/pack-assets` et les adresses signées. */
export const stickerAssetOrigin = (): string => {
  try {
    return new URL(apiConfig.base === '' ? location.href : apiConfig.base, location.href).origin;
  } catch {
    return '';
  }
};

export function stickerFilmOf(asset: PackAssetRef, origin: string = stickerAssetOrigin()): StickerFilm {
  const key = `${origin}|${asset.src}|${asset.sha256}`;
  return { key, load: sharedLottieBytes(key, lottieBytesLoader(asset, { origin })) };
}
