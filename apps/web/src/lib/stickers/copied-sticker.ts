import type { MessageSticker } from '@meeshy/shared/types/message-sticker';
import { STICKER_COPY_SCHEME, parseStickerCopy } from '@meeshy/shared/types/sticker-copy';

import type { CatalogueFileDeps } from './catalogue-file';

/**
 * **COLLER UN STICKER COPIÉ** (#22809, #22968) — le lien `meeshy-sticker:`
 * ne porte que le gabarit et ses valeurs ; l'image de repli se refait ici
 * (`stickerFileOfTemplate`), et le sticker repart avec son gabarit, donc
 * avec son SENS que chaque lecteur relit au catalogue.
 *
 * Une seule loi pour les trois endroits où l'on colle : la feuille de
 * stickers (« Coller » et Ctrl+V), le champ d'un message et celui d'un
 * commentaire. La réponse « est-ce un sticker ? » est SYNCHRONE — un
 * gestionnaire de collage doit décider sur le moment s'il retient le texte —
 * et l'image arrive ensuite.
 *
 * `alone` : dans un champ de saisie, seul un lien SEUL devient un sticker.
 * Une phrase qui en contient un reste du texte : la remplacer par un sticker
 * perdrait ce que l'auteur a écrit autour.
 */

export type CopiedStickerPick = { readonly file: File; readonly sticker: MessageSticker };

export type CopiedStickerOptions = {
  /** TÉMOIN : la relecture et le dessin du sticker. */
  readonly fileDeps?: CatalogueFileDeps | undefined;
  readonly alone?: boolean;
  /** La langue de l'EXPÉDITEUR : l'image de repli d'un sticker écrit est celle de sa langue (#22995). */
  readonly language?: string | undefined;
};

const isLoneLink = (text: string): boolean => {
  const trimmed = text.trim();
  return trimmed.startsWith(STICKER_COPY_SCHEME) && !/\s/.test(trimmed);
};

/**
 * `null` : le texte ne désigne aucun sticker, il se colle comme du texte.
 * Sinon, la promesse du sticker refait — `null` à son tour si son image ne se
 * refait pas, et alors rien ne part.
 */
export function copiedStickerPick(text: string, { fileDeps, alone = false, language }: CopiedStickerOptions = {}): Promise<CopiedStickerPick | null> | null {
  if (alone && !isLoneLink(text)) return null;
  const copied = parseStickerCopy(text);
  if (copied === null) return null;
  return import('./catalogue-file')
    .then(({ stickerFileOfTemplate }) => stickerFileOfTemplate(copied, language === undefined ? fileDeps : { ...fileDeps, languages: [language] }))
    .then((file) => (file === null ? null : { file, sticker: copied }));
}
