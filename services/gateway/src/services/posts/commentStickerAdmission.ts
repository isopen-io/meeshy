/**
 * Le STICKER D'UN COMMENTAIRE (#23142, G4b) : une référence de pack, de bibliothèque ou de fournisseur
 * passe par la MÊME porte que celle d'un message (`admitStickerRef`), et rien d'autre.
 *
 * - Le commentaire porte UNE référence, et rien à côté (ni média joint, ni lieu, ni média cité) : posée à
 *   côté d'une pièce, l'ancien lecteur dessinerait la pièce et le nouveau la référence.
 * - Le texte du commentaire est composé par l'admission, dans la langue du commentateur ; ce que le client
 *   avait posé dans `content` n'atteint pas la base, comme pour un message.
 * - Un sticker de bibliothèque est cité par le COMMENTAIRE : la citation se range après l'écriture, avec
 *   l'identifiant lu en base (`PostCommentService.addComment`), et son audience est celle de la publication
 *   (`mayReadUserSticker`).
 *
 * Le descripteur hérité ne passe pas ici, ni la référence d'emoji une fois seule : `parseMessageSticker` en
 * reste la loi.
 */
import type { MessageSticker } from '@meeshy/shared/types/message-sticker';
import { normalizeLanguageCode } from '@meeshy/shared/utils/language-normalize';
import { STICKER_REF_REFUSAL_MESSAGES } from '../messaging/messageStickerRefSend';
import { markAdmittedSticker, stickerReferenceKind } from '../stickers/messageSticker';
import {
  admitStickerRef,
  STICKER_REF_REFUSALS,
  type StickerCitationToRecord,
  type StickerRefAdmissionDeps,
} from '../stickers/stickerRefAdmission';

export type CommentStickerAdmissionInput = {
  readonly sticker: unknown;
  readonly content: string;
  readonly commenterId: string;
  /** Le commentaire porte-t-il autre chose : un média joint, un lieu, un média cité ? */
  readonly carriesOtherContent: boolean;
  /** La langue déclarée du commentaire, celle où son texte se compose. */
  readonly lang?: string;
};

export type CommentStickerAdmission =
  /** Aucune référence à prouver : le sticker reste à la loi d'une entrée client. */
  | { readonly kind: 'unchanged' }
  | {
      readonly kind: 'admitted';
      readonly sticker: MessageSticker;
      readonly content: string;
      readonly lang: string | null;
      readonly citation: StickerCitationToRecord | null;
    }
  | { readonly kind: 'refused'; readonly code: string; readonly message: string };

const refused = (code: string): CommentStickerAdmission => ({
  kind: 'refused',
  code,
  message: STICKER_REF_REFUSAL_MESSAGES[code] ?? 'Sticker refusé',
});

/** Admet la référence d'un commentaire. `deps` n'est construit que quand une référence est à prouver. */
export async function admitCommentSticker(
  deps: () => StickerRefAdmissionDeps,
  input: CommentStickerAdmissionInput,
): Promise<CommentStickerAdmission> {
  const refKind = stickerReferenceKind(input.sticker);
  if (refKind === null) return { kind: 'unchanged' };
  // #23325 — la référence d'EMOJI aussi est tout le sticker : à côté d'une pièce, d'un lieu ou d'un média
  // cité, l'ancien lecteur verrait autre chose que le nouveau. Même refus que pour un message.
  if (input.carriesOtherContent) return refused(STICKER_REF_REFUSALS.malformed);
  if (refKind === 'emoji') return { kind: 'unchanged' };

  const admission = await admitStickerRef(deps(), {
    sticker: input.sticker,
    sender: { kind: 'user', userId: input.commenterId },
    senderLang: normalizeLanguageCode(input.lang?.trim() ?? '') ?? 'fr',
  });
  switch (admission.kind) {
    case 'not-a-reference':
      return { kind: 'unchanged' };
    case 'refused':
      return refused(admission.code);
    case 'admitted':
      return {
        kind: 'admitted',
        sticker: markAdmittedSticker(admission.sticker),
        content: admission.text?.text ?? '',
        lang: admission.text?.lang ?? null,
        citation: admission.citation,
      };
  }
}

/** Ce que le commentaire ÉCRIT : la requête du client, ou ce que l'admission en a prouvé et réécrit. */
export type CommentStickerWrite = {
  readonly content: string;
  readonly sticker: unknown;
  readonly originalLanguage: string | undefined;
  readonly stickerCitation: StickerCitationToRecord | null;
};

export function commentStickerWrite(
  admission: Exclude<CommentStickerAdmission, { kind: 'refused' }>,
  request: { readonly content?: string; readonly sticker?: unknown; readonly originalLanguage?: string },
): CommentStickerWrite {
  if (admission.kind === 'unchanged') {
    return { content: request.content ?? '', sticker: request.sticker, originalLanguage: request.originalLanguage, stickerCitation: null };
  }
  return {
    content: admission.content,
    sticker: admission.sticker,
    originalLanguage: admission.lang ?? request.originalLanguage,
    stickerCitation: admission.citation,
  };
}
