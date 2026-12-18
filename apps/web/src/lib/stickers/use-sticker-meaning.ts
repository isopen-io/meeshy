import { useEffect, useState } from 'react';

import type { MessageSticker } from '@meeshy/shared/types/message-sticker';
import type { StickerSemantics } from '@meeshy/shared/types/sticker-copy';
import { stickerSemanticsIn, type StickerSearchIndex, type StickerSemanticsView } from '@meeshy/shared/utils/sticker-search';

import { catalogueEntryOfTemplate, catalogueLanguageOf, catalogueSemanticsOf, stickerCatalogue } from './catalogue';

export type StickerMeaning = {
  /** Le sens dans la langue du lecteur — `null` hors catalogue, ou tant qu'il charge. */
  readonly view: StickerSemanticsView | null;
  /** Ce qui voyage avec une copie : au moins le gabarit et ses valeurs, et tout le sens quand le catalogue le connaît. */
  readonly semantics: StickerSemantics | undefined;
};

/** La loi PURE : ce qu'un sticker veut dire, d'après l'index du catalogue. */
export function stickerMeaningOf(index: StickerSearchIndex | null, sticker: MessageSticker, language: string): StickerMeaning {
  const base: StickerSemantics | undefined =
    sticker.templateId === undefined ? undefined : { templateId: sticker.templateId, ...(sticker.slots === undefined ? {} : { slots: sticker.slots }) };
  const entry = index === null ? undefined : catalogueEntryOfTemplate(index, sticker.templateId);
  if (index === null || entry === undefined) return { view: null, semantics: base };
  return {
    view: stickerSemanticsIn(index, entry.id, catalogueLanguageOf(language)),
    semantics: { ...catalogueSemanticsOf(index, entry, sticker.slots), ...(base ?? {}) },
  };
}

const knowsTemplate = (templateId: string | undefined): boolean => templateId !== undefined && (templateId.startsWith('cat.') || templateId.startsWith('mee.'));

/**
 * **CE QUE VEUT DIRE UN STICKER REÇU** (#22809) — la fiche d'un sticker le dit
 * (titre, humeur, catégorie, mots-clés) quand il vient du catalogue Meeshy ;
 * le catalogue ne se charge que pour un gabarit qui peut y figurer.
 */
export function useStickerMeaning(sticker: MessageSticker, language: string, load: (language: string) => Promise<StickerSearchIndex> = stickerCatalogue): StickerMeaning {
  const [index, setIndex] = useState<StickerSearchIndex | null>(null);
  const wanted = knowsTemplate(sticker.templateId);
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
  return stickerMeaningOf(index, sticker, language);
}
