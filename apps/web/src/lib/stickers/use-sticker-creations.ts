import { useEffect, useRef } from 'react';

import type { StickerDefinition, StickerOrigin } from '@meeshy/shared/types/sticker-definition';

import { apiDeps } from '@/lib/api/deps';
import { createSticker } from '@/lib/api/stickers';
import { eachBounded } from '@/lib/media/each-bounded';

import { prepareStickerSource } from './prepare';
import { useMountedState } from '@/lib/view/use-mounted-state';

/** Une image choisie qui devient un sticker : son aperçu local, le temps de la réduire et de l'envoyer. */
export type StickerCreation = { readonly id: number; readonly url: string };

const CREATED_AT_ONCE = 3;

/**
 * LES STICKERS EN COURS DE CRÉATION (#26812) — chaque image choisie est là dès
 * le geste, la dernière en tête comme dans la bibliothèque, et s'efface quand
 * son sticker arrive ou est refusé. Fermer la feuille n'arrête pas l'envoi.
 */
export function useStickerCreations({
  onCreated,
  onRefused,
}: {
  readonly onCreated: (sticker: StickerDefinition) => void;
  readonly onRefused: (code: string | undefined) => void;
}): { readonly creations: readonly StickerCreation[]; readonly add: (sources: readonly Blob[], origin: StickerOrigin) => Promise<void> } {
  const [creations, setCreations] = useMountedState<readonly StickerCreation[]>([]);
  const shown = useRef<ReadonlySet<string>>(new Set());
  const lastId = useRef(0);

  useEffect(() => () => shown.current.forEach((url) => URL.revokeObjectURL(url)), []);

  const add = async (sources: readonly Blob[], origin: StickerOrigin): Promise<void> => {
    const started = sources.map((source) => {
      lastId.current += 1;
      return { id: lastId.current, url: URL.createObjectURL(source), source };
    });
    shown.current = new Set([...shown.current, ...started.map(({ url }) => url)]);
    setCreations((current) => [...started.map(({ id, url }) => ({ id, url })).reverse(), ...current]);
    await eachBounded(started, CREATED_AT_ONCE, async ({ id, url, source }) => {
      const result = await createSticker(apiDeps, { file: await prepareStickerSource(source), origin });
      if (result.ok) onCreated(result.data);
      else onRefused(result.code);
      setCreations((current) => current.filter((creation) => creation.id !== id));
      shown.current = new Set([...shown.current].filter((held) => held !== url));
      URL.revokeObjectURL(url);
    });
  };

  return { creations, add };
}
