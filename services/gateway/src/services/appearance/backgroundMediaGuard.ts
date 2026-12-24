/**
 * LE FICHIER D'UN FOND — photo ou vidéo, pour moi (#10631) comme pour tous (#26356) :
 * a-t-on le droit de le choisir ? Deux provenances, et chacune a sa loi :
 *
 *   - une pièce déjà ENVOYÉE dans cette conversation : son message la gouverne. Elle ne
 *     se choisit qu'en clair — ni vue unique, ni floutée, ni éphémère, ni d'un message
 *     retiré ou échu —, et seulement par qui LIT ce message. Le fichier reste celui du
 *     message : il n'est ni marqué, ni réécrit ;
 *   - un dépôt SANS message que l'appelant vient de faire : mesuré, rendu muet, puis
 *     MARQUÉ (`wallpaperConversationId`) pour cette conversation. La marque se pose en
 *     DERNIER, par une écriture gardée : marqué veut toujours dire mesuré et muet, et un
 *     fichier parti dans un message entre-temps ne l'est pas.
 *
 * Tout ce qui n'est pas choisissable répond de la même façon (404), sans dire pourquoi :
 * la route ne confirme l'existence d'aucune pièce. Les limites (413, 415) ne se disent
 * qu'à qui a déjà le droit de lire le fichier.
 */
import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import {
  isMediaBackground,
  type BackgroundMediaRefusal,
  type MediaConversationBackground,
  type SharedConversationBackground,
} from '@meeshy/shared/types/conversation-appearance';
import { isEndToEndAttachment } from '@meeshy/shared/types/e2ee-attachment';
import { maskedAttachment } from '@meeshy/shared/utils/attachment-protection';
import { messageProtection } from '@meeshy/shared/utils/message-protection';
import { unsetOrNull } from '../../utils/prisma-unset';
import { readerMayReadMessage } from '../messaging/messageReadAccess';
import { inspectBackgroundMedia, silenceBackgroundVideo, type BackgroundMediaInspection } from './backgroundMedia';
import { BACKGROUND_REFUSALS, type BackgroundRefusal } from './backgroundRefusal';

/** Pour qui ce fichier est choisi ; `current` est le fond commun du moment, relu par le contrat. */
export type BackgroundFileUse =
  | { readonly kind: 'personal' }
  | { readonly kind: 'shared'; readonly current: SharedConversationBackground | null };

export type BackgroundFileRequest = {
  readonly userId: string;
  readonly conversationId: string;
  readonly background: MediaConversationBackground;
  readonly use: BackgroundFileUse;
};

const PIECE_SELECT = {
  id: true, messageId: true, filePath: true, mimeType: true, uploadedBy: true, isAnonymous: true, wallpaperConversationId: true,
  isViewOnce: true, isBlurred: true, effectFlags: true, isEncrypted: true, encryptionMode: true,
  message: { select: { id: true, viewOnceBurnedAt: true, createdAt: true, conversationId: true, deletedAt: true, expiresAt: true, lifetimeEndsAt: true, ephemeralDuration: true, isViewOnce: true, isBlurred: true, effectFlags: true } },
} as const satisfies Prisma.MessageAttachmentSelect;

type Piece = Prisma.MessageAttachmentGetPayload<{ select: typeof PIECE_SELECT }>;
type SentPiece = Piece & { readonly message: NonNullable<Piece['message']> };

const UNAVAILABLE = BACKGROUND_REFUSALS['attachment-unavailable'];

const LIMIT_REFUSALS: Readonly<Record<BackgroundMediaRefusal, BackgroundRefusal>> = {
  unsupported: BACKGROUND_REFUSALS['media-unsupported'],
  'image-too-large': BACKGROUND_REFUSALS['media-too-large'],
  'video-too-large': BACKGROUND_REFUSALS['media-too-large'],
  'video-too-long': BACKGROUND_REFUSALS['video-too-long'],
};

const refusalOf = (inspection: BackgroundMediaInspection): BackgroundRefusal | null => {
  if (inspection.kind === 'admitted') return null;
  return inspection.kind === 'missing' ? UNAVAILABLE : LIMIT_REFUSALS[inspection.reason];
};

const isClear = (piece: Piece): boolean => piece.isEncrypted !== true && !isEndToEndAttachment(piece) && !maskedAttachment(piece);

const isOfKind = (piece: Piece, kind: MediaConversationBackground['kind']): boolean => piece.mimeType.startsWith(kind === 'photo' ? 'image/' : 'video/');

/**
 * La protection se lit par les DEUX lois partagées, jamais par une liste de colonnes
 * recopiée : `messageProtection` (colonnes ET bitfield, durée éphémère comprise) au
 * niveau du message, `maskedAttachment` à celui de la pièce.
 */
async function sentPieceReadable(prisma: PrismaClient, { userId, conversationId }: BackgroundFileRequest, { message }: SentPiece): Promise<boolean> {
  const protection = messageProtection(message);
  const open = message.conversationId === conversationId && message.deletedAt == null && message.viewOnceBurnedAt == null && !protection.ephemeral && !protection.viewOnce && !protection.blurred;
  return open && readerMayReadMessage(prisma, { reader: { kind: 'user', userId }, message, now: new Date(), whenHidingUnreadable: 'refuse' });
}

async function refuseSentPiece(prisma: PrismaClient, request: BackgroundFileRequest, piece: SentPiece): Promise<BackgroundRefusal | null> {
  const { background, use } = request;
  if (!isOfKind(piece, background.kind) || !(await sentPieceReadable(prisma, request, piece))) return UNAVAILABLE;
  // Livré avant les limites (#10631) : une photo du fil choisie pour SOI garde sa règle, qu'un client déjà installé connaît.
  if (use.kind === 'personal' && background.kind === 'photo') return null;
  return refusalOf(await inspectBackgroundMedia(piece.filePath, background.kind));
}

/** Régler le voile du fond commun du moment ne demande pas d'en avoir déposé le fichier. */
const isCurrentShared = ({ use, background }: BackgroundFileRequest): boolean =>
  use.kind === 'shared' && use.current !== null && isMediaBackground(use.current) && use.current.kind === background.kind && use.current.attachmentId === background.attachmentId;

/** Mesure, rend muet, puis marque : trois gestes, dans cet ordre. */
async function claimUpload(prisma: PrismaClient, { userId, conversationId, background }: BackgroundFileRequest, piece: Piece): Promise<BackgroundRefusal | null> {
  const inspection = await inspectBackgroundMedia(piece.filePath, background.kind);
  if (inspection.kind !== 'admitted') return refusalOf(inspection);
  const media = inspection.media.hasSound ? await silenceBackgroundVideo(piece.filePath, inspection.media.mimeType) : inspection.media;
  if (media === null) return BACKGROUND_REFUSALS['media-unsupported'];
  const { count } = await prisma.messageAttachment.updateMany({
    where: {
      id: piece.id,
      uploadedBy: userId,
      // Une ÉGALITÉ, celle du ménage quotidien : un dépôt sans la clé (d'avant #19801) lui
      // échappe, il ne s'effacerait donc jamais une fois remplacé.
      messageId: null,
      OR: [...unsetOrNull('wallpaperConversationId').OR, { wallpaperConversationId: conversationId }],
    },
    data: { wallpaperConversationId: conversationId, fileSize: media.bytes, ...(media.durationMs === null ? {} : { duration: media.durationMs }) },
  });
  return count === 1 ? null : UNAVAILABLE;
}

async function refuseUpload(prisma: PrismaClient, request: BackgroundFileRequest, piece: Piece): Promise<BackgroundRefusal | null> {
  if (piece.messageId != null) return UNAVAILABLE;
  const isMarkedHere = piece.wallpaperConversationId === request.conversationId;
  if (piece.wallpaperConversationId != null && !isMarkedHere) return UNAVAILABLE;
  if (isMarkedHere && isCurrentShared(request)) return null;
  if (piece.uploadedBy !== request.userId || piece.isAnonymous) return UNAVAILABLE;
  return isMarkedHere && isOfKind(piece, request.background.kind) ? null : claimUpload(prisma, request, piece);
}

const isSent = (piece: Piece): piece is SentPiece => piece.message != null;

/** `null` : ce fichier peut servir de fond. Sinon, ce que la route répond. */
export async function refuseBackgroundFile(prisma: PrismaClient, request: BackgroundFileRequest): Promise<BackgroundRefusal | null> {
  const piece = await prisma.messageAttachment.findUnique({ where: { id: request.background.attachmentId }, select: PIECE_SELECT });
  if (piece === null || !isClear(piece)) return UNAVAILABLE;
  return isSent(piece) ? refuseSentPiece(prisma, request, piece) : refuseUpload(prisma, request, piece);
}
