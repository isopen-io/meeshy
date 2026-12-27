import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { MESSAGE_EFFECT_FLAGS } from '@meeshy/shared/types/message-effect-flags';

import { MESSAGE_SIDE_PROTECTION_SELECT, sideContentAccess } from './mediaSideContent';
import { attachmentSideContentSelect } from './attachmentIncludes';
import { ADMITTED_FILE_READER_WHERE, LINKED_READER_SELECT, withoutDeadShareLinks } from './fileReaderAdmission';
import { READER_LIFECYCLE_MESSAGE_SELECT, readerStillReadsBytes } from './readerAttachmentLifecycle';

/**
 * QUI A OUVERT CETTE PIÈCE PROTÉGÉE ? (#21818, décision du porteur du 2026-12-24)
 *
 * Le serveur ne transcrit ni ne traduit une pièce en vue unique, floutée ou
 * éphémère avant son ouverture. Après, il le fait à la demande, pour ce lecteur.
 *
 * « Ouverte » se lit dans ce que la passerelle a ÉCRIT :
 * - son auteur l'a ouverte par nature ;
 * - une vue unique est ouverte par sa CONSOMMATION (`viewedOnceAt`), et elle
 *   seule : une écoute déclarée sans consommer rendrait le texte sans brûler ;
 * - une pièce floutée ou éphémère l'est par son écoute
 *   (`AttachmentStatusEntry.listenedAt`) : aucune levée de flou n'est
 *   enregistrée, et le décompte d'un éphémère part dès sa réception.
 *
 * Une ouverture qui a expiré pour ce lecteur (vue unique brûlée, décompte échu)
 * ne vaut plus. Une lecture qui ne conclut pas répond « pas ouverte ».
 */
export type PieceReader = { readonly userId: string } | { readonly participantId: string };

/** Un invité est désigné par sa participation, un inscrit par son compte. */
export const pieceReaderOf = (caller: {
  readonly isAnonymous?: boolean;
  readonly userId?: string;
  readonly participantId?: string;
}): PieceReader =>
  caller.isAnonymous && caller.participantId ? { participantId: caller.participantId } : { userId: caller.userId ?? '' };

type OpeningPrisma = Pick<PrismaClient, 'messageAttachment' | 'messageStatusEntry' | 'attachmentStatusEntry' | 'participant' | 'conversationShareLink'>;

const PIECE_SELECT = {
  ...attachmentSideContentSelect,
  message: { select: { ...MESSAGE_SIDE_PROTECTION_SELECT, ...READER_LIFECYCLE_MESSAGE_SELECT, id: true, conversationId: true } },
} as const;

const loadPiece = (prisma: OpeningPrisma, attachmentId: string) =>
  prisma.messageAttachment.findUnique({ where: { id: attachmentId }, select: PIECE_SELECT });

type Piece = NonNullable<Awaited<ReturnType<typeof loadPiece>>>;

const isViewOnce = (piece: Piece): boolean =>
  piece.isViewOnce === true ||
  piece.message?.isViewOnce === true ||
  (((piece.effectFlags ?? 0) | (piece.message?.effectFlags ?? 0)) & MESSAGE_EFFECT_FLAGS.VIEW_ONCE) !== 0;

type Opener = { readonly id: string; readonly userId: string | null };

async function openersOf(
  prisma: OpeningPrisma,
  attachmentId: string,
  piece: Piece,
  now: Date,
  only?: string,
): Promise<readonly Opener[]> {
  const { message } = piece;
  if (!message || (message.expiresAt && message.expiresAt <= now)) return [];
  const among = only ? { participantId: only } : {};
  const opened = isViewOnce(piece)
    ? (await prisma.messageStatusEntry.findMany({
        where: { messageId: message.id, ...among, AND: [{ viewedOnceAt: { isSet: true } }, { viewedOnceAt: { not: null } }] },
        select: { participantId: true },
      }))
    : (await prisma.attachmentStatusEntry.findMany({
        where: { attachmentId, ...among, AND: [{ listenedAt: { isSet: true } }, { listenedAt: { not: null } }] },
        select: { participantId: true },
      }));
  const proven = new Set([
    ...(message.senderId && (!only || only === message.senderId) ? [message.senderId] : []),
    ...opened.map((entry) => entry.participantId),
  ]);
  if (proven.size === 0) return [];
  const members = await withoutDeadShareLinks(prisma, await prisma.participant.findMany({
    where: { id: { in: [...proven] }, conversationId: message.conversationId, ...ADMITTED_FILE_READER_WHERE },
    select: { id: true, userId: true, ...LINKED_READER_SELECT },
    take: proven.size,
  }), now);
  const still = await Promise.all(members.map((member) => readerStillReadsBytes(prisma, {
    messageId: message.id, message, attachmentIsViewOnce: piece.isViewOnce, readerParticipantId: member.id, now,
  })));
  return members.filter((_member, index) => still[index]);
}

/**
 * La passerelle peut-elle produire ou rendre, POUR CE LECTEUR, le texte de cette
 * pièce ? Une pièce ordinaire : oui. Une pièce protégée : s'il l'a ouverte. Une
 * pièce que la passerelle ne lit pas, ou supprimée : non.
 *
 * Ne remplace pas le droit de lire (`resolveAttachmentReadVerdict`), que
 * l'appelant vérifie avant.
 */
export async function sideContentProducibleForReader(
  prisma: OpeningPrisma,
  input: { readonly attachmentId: string; readonly reader: PieceReader; readonly now?: Date },
): Promise<boolean> {
  try {
    const piece = await loadPiece(prisma, input.attachmentId);
    if (!piece) return false;
    const access = sideContentAccess(piece, piece.message ?? null);
    if (access !== 'opened-readers') return access === 'open';
    // Une pièce pas encore envoyée n'est lisible que de celui qui l'a déposée.
    if (!piece.message) return true;
    const reader = input.reader;
    const participantId = 'participantId' in reader
      ? reader.participantId
      : (await prisma.participant.findFirst({
          where: { userId: reader.userId, conversationId: piece.message.conversationId, ...ADMITTED_FILE_READER_WHERE },
          select: { id: true },
        }))?.id;
    if (!participantId) return false;
    return (await openersOf(prisma, input.attachmentId, piece, input.now ?? new Date(), participantId)).length > 0;
  } catch {
    return false;
  }
}

/** Les lecteurs à qui un texte produit pour cette pièce protégée peut être remis. Une lecture en échec se propage. */
export async function openedPieceReaders(prisma: OpeningPrisma, attachmentId: string, now: Date = new Date()): Promise<readonly Opener[]> {
  const piece = await loadPiece(prisma, attachmentId);
  if (!piece || sideContentAccess(piece, piece.message ?? null) !== 'opened-readers') return [];
  return openersOf(prisma, attachmentId, piece, now);
}
