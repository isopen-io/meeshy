import { createContext, useContext, useEffect, useMemo, useState } from 'react';

import type { StickerSearchIndex } from '@meeshy/shared/utils/sticker-search';

import type { Message } from '@/lib/api/types';
import { stickerOf } from '@/lib/view/message-body';

import { stickerCatalogue } from './catalogue';
import { stickerDuoThread, type AwaitedStickerTemplates, type StickerDuoThread, type StickerFusionView } from './sticker-duos';

/**
 * **LES STICKERS À DEUX, BRANCHÉS AU FIL** (#22853) — l'écran du fil calcule
 * UNE fois ce que ses messages deviennent (`useStickerDuoThread`) et le pose
 * dans `StickerDuoContext` : la bulle y lit sa fusion, la feuille de stickers
 * ce qu'elle doit proposer en premier. Hors du fil (commentaires, aperçus),
 * aucun contexte : rien ne fusionne, rien n'est proposé.
 *
 * Le catalogue ne se charge que si le fil porte un sticker du catalogue.
 */
export const StickerDuoContext = createContext<StickerDuoThread | null>(null);

const carriesCatalogueSticker = (messages: readonly Message[]): boolean =>
  messages.some((message) => stickerOf(message)?.templateId?.startsWith('cat.') === true);

export function useStickerDuoThread(
  messages: readonly Message[],
  language: string,
  viewerId: string,
  load: (language: string) => Promise<StickerSearchIndex> = stickerCatalogue,
): StickerDuoThread {
  const [index, setIndex] = useState<StickerSearchIndex | null>(null);
  const wanted = index === null && carriesCatalogueSticker(messages);
  useEffect(() => {
    if (!wanted) return undefined;
    let live = true;
    load(language).then(
      (loaded) => live && setIndex(loaded),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [wanted, language, load]);
  return useMemo(() => stickerDuoThread(messages, index, language, viewerId), [messages, index, language, viewerId]);
}

export const useStickerFusion = (messageId: string | undefined): StickerFusionView | undefined => {
  const thread = useContext(StickerDuoContext);
  return messageId === undefined ? undefined : thread?.fusions.get(messageId);
};

export const useAwaitedStickerTemplates = (): AwaitedStickerTemplates | null => useContext(StickerDuoContext)?.awaited ?? null;
