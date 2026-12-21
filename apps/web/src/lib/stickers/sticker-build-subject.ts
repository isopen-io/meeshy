import type { MessageSticker } from '@meeshy/shared/types/message-sticker';
import type { StickerReplyKind } from '@meeshy/shared/types/sticker-copy';

import type { Attachment, Message } from '@/lib/api/types';
import { protectionOf } from '@/lib/reading-mode/protection';
import { catalogueAssetOfTemplate } from '@/lib/stickers/catalogue';
import { emojiOnlyOf, stickerOf } from '@/lib/view/message-body';

/**
 * **CE QU'UN STICKER CONSTRUIT PREND À UNE RÉPONSE** (#22985) — le sticker
 * d'origine (le message auquel on répond) et la réponse, réduite à ce que la
 * composition sait poser : un texte, des emoji, un sticker, une image ou une
 * vidéo.
 *
 * Construire, c'est garder une copie durable : un message protégé (vue
 * unique, flou, éphémère, supprimé) ou une pièce protégée ne se construit
 * JAMAIS, ni côté réponse ni côté origine. `null` ⇒ l'action n'est pas offerte.
 */

export type StickerBuildReply =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'emoji'; readonly text: string }
  | { readonly kind: 'sticker'; readonly url: string }
  | { readonly kind: 'image'; readonly url: string }
  | { readonly kind: 'video'; readonly url: string; readonly durationSeconds: number | null };

export type StickerBuildSubject = {
  readonly origin: { readonly url: string; readonly sticker: MessageSticker };
  readonly reply: StickerBuildReply;
};

export const stickerBuildReplyKindOf = (reply: StickerBuildReply): StickerReplyKind => reply.kind;

type Piece = Pick<Attachment, 'mimeType' | 'fileUrl' | 'isViewOnce' | 'isBlurred'> & { readonly duration?: number };

const durable = (message: Message, now: number): boolean =>
  protectionOf(message, now) === 'standard' && message.expiresAt == null && !((message.ephemeralDuration ?? 0) > 0);

const piecesOf = (message: Message): readonly Piece[] => message.attachments ?? [];

const openPiece = (piece: Piece): boolean => piece.isViewOnce !== true && piece.isBlurred !== true && piece.fileUrl !== '';

const stickerPictureOf = (message: Message, sticker: MessageSticker): string | null => {
  const piece = piecesOf(message)[0];
  if (piece !== undefined && openPiece(piece)) return piece.fileUrl;
  return catalogueAssetOfTemplate(sticker.templateId);
};

function replyOf(message: Message, servedText: string): StickerBuildReply | null {
  const sticker = stickerOf(message);
  if (sticker !== null) {
    const url = stickerPictureOf(message, sticker);
    return url === null ? null : { kind: 'sticker', url };
  }
  const pieces = piecesOf(message);
  if (pieces.some((piece) => !openPiece(piece))) return null;
  const visual = pieces.find((piece) => piece.mimeType.startsWith('image/') || piece.mimeType.startsWith('video/'));
  if (visual !== undefined) {
    return visual.mimeType.startsWith('video/')
      ? { kind: 'video', url: visual.fileUrl, durationSeconds: typeof visual.duration === 'number' && visual.duration > 0 ? visual.duration / 1000 : null }
      : { kind: 'image', url: visual.fileUrl };
  }
  const text = servedText.trim();
  if (text === '' || pieces.length > 0) return null;
  return emojiOnlyOf({ content: text, attachmentCount: 0, hasPlace: false }) === null ? { kind: 'text', text } : { kind: 'emoji', text };
}

export function stickerBuildSubjectOf(input: {
  readonly message: Message;
  readonly parent: Message | undefined;
  /** Le texte de la réponse tel que le lecteur le lit (Prisme). */
  readonly servedText: string;
  readonly now: number;
}): StickerBuildSubject | null {
  const { message, parent, now } = input;
  if (parent === undefined || !durable(message, now) || !durable(parent, now)) return null;
  const sticker = stickerOf(parent);
  if (sticker === null) return null;
  const url = stickerPictureOf(parent, sticker);
  if (url === null) return null;
  const reply = replyOf(message, input.servedText);
  return reply === null ? null : { origin: { url, sticker }, reply };
}
