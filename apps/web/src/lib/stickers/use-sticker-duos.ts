import { useCallback, useEffect, useMemo, useState } from 'react';
import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';

import type { MessageSticker } from '@meeshy/shared/types/message-sticker';
import type { StickerSearchIndex } from '@meeshy/shared/utils/sticker-search';

import type { Message } from '@/lib/api/types';
import { placeRows, withSuiteMarks, type PlacedMessage, type PlaceOptions } from '@/lib/grouping';
import { useRevealedOnce } from '@/lib/reading-mode/revealed-once';
import { stickerOf } from '@/lib/view/message-body';

import { stickerCatalogue } from './catalogue';
import { stickerDuoThread, stickerReplyTargetOf, type AwaitedStickerTemplates } from './sticker-duos';

/**
 * **LES STICKERS À DEUX, BRANCHÉS AU FIL** (#22853) — l'écran du fil range ses
 * messages par `useThreadStickerDuos`, qui rend les rangées ET ce qu'elles
 * deviennent : la moitié absorbée n'a plus de rangée, la rangée qui la
 * complète porte sa `fusion`. La moitié qu'une autre personne a laissée
 * ouverte est publiée dans un petit magasin que la feuille de stickers lit
 * (`useAwaitedStickerTemplates`) : la feuille vit dans le composeur, loin des
 * rangées, et ne reçoit rien d'autre du fil. Le magasin se vide quand le fil
 * se ferme ; hors du fil (commentaires), rien n'est proposé.
 *
 * Le catalogue ne se charge que si le fil porte un sticker du catalogue. Les
 * séparateurs de jour sont du CHROME : ils parlent la langue d'interface,
 * jamais celle du Prisme (#10817) ; la légende d'une fusion, elle, est du
 * contenu et suit la langue du lecteur.
 */

const awaitedStore = createStore<{ readonly awaited: AwaitedStickerTemplates | null }>(() => ({ awaited: null }));

export const useAwaitedStickerTemplates = (): AwaitedStickerTemplates | null => useStore(awaitedStore, (state) => state.awaited);

/** TÉMOIN SEUL : la moitié qu'un fil a publiée. */
export const publishAwaitedStickerTemplatesForTests = (awaited: AwaitedStickerTemplates | null): void => awaitedStore.setState({ awaited });

const carriesCatalogueSticker = (messages: readonly Message[]): boolean =>
  messages.some((message) => stickerOf(message)?.templateId?.startsWith('cat.') === true);

export function useThreadStickerDuos(params: {
  readonly messages: readonly Message[];
  readonly interfaceLanguage: string;
  readonly readerLanguage: string | undefined;
  readonly viewerId: string;
  readonly load?: (language: string) => Promise<StickerSearchIndex>;
  /** Voir `PlaceOptions.translationOf` (#26314). */
  readonly translationOf?: NonNullable<PlaceOptions['translationOf']>;
}): { readonly placed: readonly PlacedMessage[]; readonly stickerReplyTarget: (sticker: MessageSticker) => string | null } {
  const { messages, interfaceLanguage, viewerId, load = stickerCatalogue, translationOf } = params;
  const language = params.readerLanguage ?? interfaceLanguage;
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

  const revealedOnce = useRevealedOnce();
  const duos = useMemo(
    () => stickerDuoThread(messages, index, language, viewerId, { now: Date.now(), revealedOnce }),
    [messages, index, language, viewerId, revealedOnce],
  );
  const rows = useMemo(
    () =>
      placeRows(duos.visible, { locale: interfaceLanguage }).map((row) => {
        const fusion = duos.fusions.get(row.message.id);
        return fusion === undefined ? row : { ...row, fusion };
      }),
    [duos, interfaceLanguage],
  );
  /* À part : une demande qui change d'état ne replace pas le fil, elle ne refait que la marque de sa suite (#26433). */
  const placed = useMemo(() => withSuiteMarks(rows, { locale: interfaceLanguage, ...(translationOf === undefined ? {} : { translationOf }) }), [rows, interfaceLanguage, translationOf]);

  const awaited = duos.awaited;
  useEffect(() => {
    awaitedStore.setState({ awaited });
    return () => awaitedStore.setState({ awaited: null });
  }, [awaited]);
  const stickerReplyTarget = useCallback((sticker: MessageSticker) => stickerReplyTargetOf(awaited, sticker), [awaited]);
  return { placed, stickerReplyTarget };
}
