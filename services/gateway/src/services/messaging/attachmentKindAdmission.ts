/**
 * Ce qu'un participant a le droit de RATTACHER à un message, à l'envoi — la
 * route REST canonique et `message:send-with-attachments` convergent ici
 * (`MessagingService.handleMessage`, étape 3.8).
 *
 * Deux régimes, et un seul s'applique :
 *
 * - le lien de l'INVITÉ liste ses familles, ou sa conversation les plafonne
 *   (World Wide, #10001) : chaque pièce doit appartenir à une famille ouverte,
 *   lue sur le type ADMIS à l'upload — que la garde de `ContentSignature.ts` a
 *   prouvé sur le contenu entier. Ni `allowAnonymousFiles` ni l'instantané du
 *   join n'entrent (#10029) : un invité entré quand le lien fermait la porte des
 *   fichiers joint son `.txt`. Seul un refus EXPLICITE de l'hôte
 *   (`anonymousSession.rights`) reste souverain ;
 * - sinon, la règle de #5151 : le droit de chaque type, résolu depuis
 *   l'instantané et sa surcharge.
 *
 * Un compte n'a pas de lien d'invité : seul le second régime le concerne.
 */

import { createHash } from 'crypto';
import path from 'path';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import {
  CATALOG_STICKER_MIME_TYPES,
  CATALOG_STICKER_SEND_RIGHT,
  catalogPackItemTemplateId,
  isCatalogStickerProven,
} from '@meeshy/shared/utils/catalog-sticker-proof';
import {
  GUEST_ATTACHMENT_REFUSAL_CODES,
  guestAttachmentKindOfMimeType,
  type GuestAttachmentKind,
} from '@meeshy/shared/types/guest-attachment-kinds';
import type { ParticipantPermissions } from '@meeshy/shared/types/participant';
import { STICKER_LIMITS } from '@meeshy/shared/types/sticker-definition';
import { guestAttachmentKindsOf } from '../attachments/ContentSignature';
import { attachmentSendRightForMimeType, type ParticipantRightsOverride } from '../participantRights';
import { readStoredFileBytes } from '../attachments/atRest/atRestFiles';
import { parseMessageSticker } from '../stickers/messageSticker';

const ATTACHMENT_RIGHT_NOT_PERMITTED = 'ATTACHMENT_RIGHT_NOT_PERMITTED';

export type AttachmentSendRefusal = {
  readonly code: typeof ATTACHMENT_RIGHT_NOT_PERMITTED | typeof GUEST_ATTACHMENT_REFUSAL_CODES.KIND_NOT_ALLOWED;
  readonly message: string;
};

const RIGHT_REFUSAL: AttachmentSendRefusal = {
  code: ATTACHMENT_RIGHT_NOT_PERMITTED,
  message: 'Vous n\'êtes pas autorisé à envoyer ce type de pièce jointe',
};

/**
 * Les familles ouvertes à l'invité de ce lien, ou `null` quand le lien ne
 * restreint pas par famille. Un lien disparu ne rouvre rien : la conversation
 * garde son plafond.
 */
export async function loadGuestAttachmentKinds(
  prisma: Pick<PrismaClient, 'conversationShareLink' | 'conversation'>,
  params: { readonly shareLinkId: string; readonly conversationId: string },
): Promise<readonly GuestAttachmentKind[] | null> {
  const link = await prisma.conversationShareLink.findUnique({
    where: { id: params.shareLinkId },
    select: { allowedAttachmentKinds: true, conversation: { select: { identifier: true } } },
  });
  if (link) return guestAttachmentKindsOf(link);
  const conversation = await prisma.conversation.findUnique({ where: { id: params.conversationId }, select: { identifier: true } });
  return guestAttachmentKindsOf({ conversation });
}

/**
 * Ce qu'un envoi fait PORTER à son message : les pièces rattachées, mais aussi
 * celles qu'un TRANSFERT (`forwardedFromId`) ou une DIFFUSION
 * (`copyAttachmentsFromMessageId`) recopie depuis sa source
 * (`MessageProcessor.handleAttachments`) avec l'expéditeur pour auteur. Une
 * garde qui ne lirait que `attachmentIds` laisserait un invité de World Wide
 * faire porter une image à son message en transférant celui d'un compte
 * (#10051). L'union est volontaire : quelle que soit la branche que la copie
 * prend, rien de ce qu'elle peut recopier n'échappe à la garde.
 */
export type CarriedAttachments = {
  readonly attachmentIds?: readonly string[];
  readonly forwardedFromId?: string;
  readonly copyAttachmentsFromMessageId?: string;
};

export function carriesAttachments(carried: CarriedAttachments): boolean {
  return Boolean(carried.attachmentIds?.length || carried.forwardedFromId || carried.copyAttachmentsFromMessageId);
}

export async function loadCarriedAttachmentMimeTypes(
  prisma: Pick<PrismaClient, 'messageAttachment'>,
  carried: CarriedAttachments,
): Promise<readonly (string | null)[]> {
  const sourceMessageIds = [carried.forwardedFromId, carried.copyAttachmentsFromMessageId]
    .filter((id): id is string => Boolean(id));
  const clauses = [
    ...(carried.attachmentIds?.length ? [{ id: { in: [...carried.attachmentIds] } }] : []),
    ...(sourceMessageIds.length ? [{ messageId: { in: sourceMessageIds } }] : []),
  ];
  if (clauses.length === 0) return [];
  const attachments = await prisma.messageAttachment.findMany({
    where: { OR: clauses },
    select: { mimeType: true },
  });
  return attachments.map((attachment) => attachment.mimeType);
}

/** Les octets GARDÉS d'une pièce, sous la racine des dépôts ; `null` quand ils ne se lisent pas. */
export type StoredAttachmentBytesReader = (filePath: string) => Promise<Buffer | null>;

export const readUploadedAttachmentBytes: StoredAttachmentBytesReader = async (filePath) => {
  const uploadRoot = path.resolve(process.env.UPLOAD_PATH || '/app/uploads');
  const absolutePath = path.resolve(uploadRoot, filePath);
  if (!absolutePath.startsWith(`${uploadRoot}${path.sep}`)) return null;
  return readStoredFileBytes(absolutePath, { uploadRoot }).catch(() => null);
};

const sha256Of = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

/**
 * #23026 — la pièce rattachée est-elle un sticker du CATALOGUE, PROUVÉ ? Seule
 * l'empreinte des octets gardés le dit, confrontée aux éléments des packs
 * PUBLIÉS (`StickerPackItem.sha256`) et au gabarit que le descripteur nomme
 * (`isCatalogStickerProven`, `@meeshy/shared`). Le descripteur seul ne prouve
 * rien. Tout ce qui ne se lit pas — ligne absente, pièce chiffrée, octets
 * illisibles — n'est pas prouvé : la pièce garde le droit de son type.
 *
 * Rien n'est LU avant que la ligne puisse être un élément : type d'image de
 * sticker, taille sous le plafond des stickers gardés, et au moins un élément
 * publié de la MÊME taille (`sizeBytes`). Sans ces trois bornes, une vidéo de
 * plusieurs gigaoctets déclarée sticker serait chargée en mémoire à chaque
 * envoi refusé, et la pièce non rattachée resterait réutilisable.
 */
export async function proveCatalogSticker(
  prisma: Pick<PrismaClient, 'messageAttachment' | 'stickerPackItem'>,
  params: {
    readonly carried: CarriedAttachments;
    readonly sticker: unknown;
    readonly readBytes?: StoredAttachmentBytesReader;
  },
): Promise<boolean> {
  const { carried } = params;
  const sticker = parseMessageSticker(params.sticker);
  const copiesFromSource = Boolean(carried.forwardedFromId || carried.copyAttachmentsFromMessageId);
  const attachmentIds = carried.attachmentIds ?? [];
  if (!sticker?.templateId || sticker.slots !== undefined || copiesFromSource || attachmentIds.length !== 1) return false;

  const attachments = await prisma.messageAttachment.findMany({
    where: { id: { in: [...attachmentIds] } },
    select: { mimeType: true, filePath: true, fileSize: true, isEncrypted: true },
  });
  const [attachment] = attachments;
  if (attachments.length !== 1 || !attachment || attachment.isEncrypted) return false;
  if (!CATALOG_STICKER_MIME_TYPES.includes(attachment.mimeType)) return false;
  if (!(attachment.fileSize > 0 && attachment.fileSize <= STICKER_LIMITS.maxBytes)) return false;

  const candidates = await prisma.stickerPackItem.findMany({
    where: { sizeBytes: attachment.fileSize, sha256: { not: null }, pack: { is: { status: 'approved' } } },
    select: { key: true, sha256: true, pack: { select: { slug: true } } },
  });
  if (candidates.length === 0) return false;
  const bytes = await (params.readBytes ?? readUploadedAttachmentBytes)(attachment.filePath);
  if (!bytes || bytes.length > STICKER_LIMITS.maxBytes) return false;
  const sha256 = sha256Of(bytes);

  const templateIds = candidates
    .filter((item) => item.sha256?.toLowerCase() === sha256)
    .map((item) => catalogPackItemTemplateId({ packSlug: item.pack.slug, itemKey: item.key }));
  return isCatalogStickerProven({
    sticker,
    pieces: [{ mimeType: attachment.mimeType, sha256 }],
    copiesFromSource,
    catalogTemplateIdsByDigest: new Map([[sha256, templateIds]]),
  });
}

/**
 * Le refus, ou `null` quand chaque pièce peut être rattachée.
 *
 * `provenCatalogSticker` (#23026) : la seule pièce est un sticker du catalogue
 * prouvé par `proveCatalogSticker` — elle relève alors du droit d'ÉCRIRE, plus
 * de celui des images. Le régime de l'invité d'un lien à familles n'est pas
 * concerné : ses familles restent souveraines.
 */
export function attachmentSendRefusal(params: {
  readonly mimeTypes: readonly (string | null | undefined)[];
  readonly guestKinds: readonly GuestAttachmentKind[] | null;
  readonly senderRights: ParticipantPermissions | null;
  readonly hostOverride: ParticipantRightsOverride | null | undefined;
  readonly provenCatalogSticker?: boolean;
}): AttachmentSendRefusal | null {
  const { mimeTypes, guestKinds, senderRights, hostOverride, provenCatalogSticker } = params;
  if (guestKinds !== null) {
    const outsideKinds = mimeTypes.some((mimeType) => {
      const kind = guestAttachmentKindOfMimeType(mimeType);
      return !kind || !guestKinds.includes(kind);
    });
    if (outsideKinds) {
      return {
        code: GUEST_ATTACHMENT_REFUSAL_CODES.KIND_NOT_ALLOWED,
        message: `Les invités ne peuvent joindre ici que : ${guestKinds.join(', ') || 'aucune pièce jointe'}`,
      };
    }
    return mimeTypes.some((mimeType) => hostOverride?.[attachmentSendRightForMimeType(mimeType)] === false) ? RIGHT_REFUSAL : null;
  }
  if (!senderRights) return null;
  if (provenCatalogSticker && mimeTypes.length === 1) {
    return senderRights[CATALOG_STICKER_SEND_RIGHT] === false ? RIGHT_REFUSAL : null;
  }
  return mimeTypes.some((mimeType) => senderRights[attachmentSendRightForMimeType(mimeType)] === false) ? RIGHT_REFUSAL : null;
}

/**
 * #14107 (audit B5) — un compte dont un droit de média est explicitement FERMÉ
 * (l'expéditeur d'une demande non acceptée, à tout âge) voit ses transferts et diffusions
 * gardés comme ses rattachements : sinon un transfert recopie l'image fermée.
 */
export const closesSomeMedia = (rights: { readonly [K: string]: boolean | null | undefined } | null): boolean =>
  rights !== null && ['canSendFiles', 'canSendImages', 'canSendVideos', 'canSendAudios'].some((right) => rights[right] === false);
