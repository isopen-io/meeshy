/**
 * L'ENVOI d'un message de type `sticker` (#23142, #23146) : la porte que les trois transports (REST,
 * `message:send`, `message:send-with-attachments`) passent dans `MessagingService.handleMessage`.
 *
 * - Un champ `sticker` qui porte une référence de pack, de bibliothèque ou de fournisseur passe par
 *   `admitStickerRef` ; la requête est RÉÉCRITE avec ce qu'elle a admis : le descripteur (la référence
 *   seule, marquée admise), le texte du message composé dans la langue de l'expéditeur, et le type
 *   `sticker`. Ce que le client avait posé dans `content` n'atteint jamais la base.
 * - Une conversation chiffrée de bout en bout refuse la référence en clair AVANT toute lecture ou
 *   écriture (fail-closed, #13113) : en E2EE elle voyagera dans la charge chiffrée (E2).
 * - Un `messageType: 'sticker'` sans référence est refusé : le type ne se déclare pas sans son contenu.
 * - La citation d'un sticker de bibliothèque se range APRÈS l'écriture, avec la conversation et
 *   l'identifiant du message LUS EN BASE, jamais pris de la charge (`recordMessageStickerCitation`).
 *
 * L'ancien format (PNG joint + `metadata.sticker` hérité) et la référence d'emoji ne passent pas ici :
 * `parseMessageSticker` en reste la loi.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { MessageRequest } from '@meeshy/shared/types/messaging';
import { normalizeLanguageCode } from '@meeshy/shared/utils/language-normalize';
import { PARTICIPATION_VIVANTE } from '../../routes/conversations/utils/access-control';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { startupPackIndex, startupStickerPackRevisions } from '../packs/PackIndex';
import { carriesStickerReference, markAdmittedSticker } from '../stickers/messageSticker';
import { markStickerCited } from '../stickers/StickerLibrary';
import { communityStickerPackRevisions, layeredStickerPackRevisions } from '../stickers/StickerPackRevisions';
import { admitStickerRef, type StickerCitationToRecord, type StickerRefAdmissionDeps } from '../stickers/stickerRefAdmission';
import { UserStickerCitations } from '../stickers/UserStickerCitations';
import { mayReadUserSticker } from '../stickers/userStickerReadAccess';
import { E2EE_PLAINTEXT_REFUSED, E2EE_PLAINTEXT_STICKER_REFUSAL_MESSAGE, isEndToEndMode } from './e2eePlaintextAdmission';

const logger = enhancedLogger.child({ module: 'messageStickerRefSend' });

export const STICKER_MESSAGE_TYPE = 'sticker';

/** Un `messageType: 'sticker'` sans référence : le type ne se déclare pas sans son contenu. */
export const STICKER_TYPE_WITHOUT_REFERENCE = 'STICKER_TYPE_WITHOUT_REFERENCE';

export type StickerSendAdmission =
  | { readonly kind: 'send'; readonly request: MessageRequest; readonly citation: StickerCitationToRecord | null }
  | { readonly kind: 'refused'; readonly code: string; readonly message: string };

export type StickerSendDb = Pick<PrismaClient, 'conversation' | 'participant'>;

export type StickerSendInput = {
  readonly request: MessageRequest;
  readonly conversationId: string;
  readonly participantId: string;
};

const REFUSAL_MESSAGES: Readonly<Record<string, string>> = {
  STICKER_REF_MALFORMED: 'Ce sticker est mal formé',
  STICKER_PACK_ITEM_UNKNOWN: 'Ce sticker n’existe pas dans la version de pack citée',
  STICKER_USER_UNAVAILABLE: 'Ce sticker n’est pas disponible',
};

/** Les dépendances de production : les versions servies (registre puis base), la bibliothèque, la loi de lecture. */
export function productionStickerRefAdmissionDeps(prisma: PrismaClient): StickerRefAdmissionDeps {
  const citations = new UserStickerCitations({ prisma });
  return {
    revisions: layeredStickerPackRevisions({
      shelf: startupPackIndex(),
      official: startupStickerPackRevisions(),
      community: communityStickerPackRevisions({ prisma }),
    }),
    findUserSticker: (publicId) =>
      prisma.userSticker.findFirst({
        where: { publicId },
        select: { id: true, userId: true, description: true, deletedAt: true, moderationHiddenAt: true },
      }),
    mayReadCited: (sticker, reader, now) =>
      mayReadUserSticker(prisma, citations, { sticker, reader, ownerStillKeepsIt: sticker.deletedAt === null, now }),
    markCited: (rowId, at) => markStickerCited(prisma, rowId, at),
  };
}

const unchanged = (request: MessageRequest): StickerSendAdmission => ({ kind: 'send', request, citation: null });

const declaresStickerType = (request: MessageRequest): boolean => request.messageType?.trim().toLowerCase() === STICKER_MESSAGE_TYPE;

/**
 * Admet le sticker d'un envoi et rend la requête à écrire. `deps` se passe en témoin ; la production lit
 * `productionStickerRefAdmissionDeps`, construite seulement quand une référence est à prouver.
 */
export async function admitSendSticker(db: StickerSendDb, deps: () => StickerRefAdmissionDeps, input: StickerSendInput): Promise<StickerSendAdmission> {
  const { request } = input;
  if (!carriesStickerReference(request.sticker)) {
    return declaresStickerType(request)
      ? { kind: 'refused', code: STICKER_TYPE_WITHOUT_REFERENCE, message: 'Un message sticker porte une référence de sticker' }
      : unchanged(request);
  }

  const regime = await db.conversation.findUnique({ where: { id: input.conversationId }, select: { encryptionMode: true } });
  if (isEndToEndMode(regime?.encryptionMode)) {
    return { kind: 'refused', code: E2EE_PLAINTEXT_REFUSED, message: E2EE_PLAINTEXT_STICKER_REFUSAL_MESSAGE };
  }

  const member = await db.participant.findFirst({ where: { id: input.participantId, ...PARTICIPATION_VIVANTE }, select: { userId: true } });
  const senderLang = normalizeLanguageCode(request.originalLanguage?.trim() ?? '') ?? 'fr';
  const admission = await admitStickerRef(deps(), {
    sticker: request.sticker,
    sender: member?.userId ? { kind: 'user', userId: member.userId } : { kind: 'participant', participantId: input.participantId },
    senderLang,
  });

  switch (admission.kind) {
    case 'not-a-reference':
      return unchanged(request);
    case 'refused':
      return { kind: 'refused', code: admission.code, message: REFUSAL_MESSAGES[admission.code] ?? 'Sticker refusé' };
    case 'admitted':
      return {
        kind: 'send',
        citation: admission.citation,
        request: {
          ...request,
          sticker: markAdmittedSticker(admission.sticker),
          content: admission.text?.text ?? '',
          messageType: STICKER_MESSAGE_TYPE,
          ...(admission.text?.lang ? { originalLanguage: admission.text.lang } : {}),
        },
      };
  }
}

/**
 * Range la citation d'un sticker de bibliothèque, une fois le message écrit : sa conversation et son
 * identifiant viennent de la ligne, jamais de la charge du client. Un échec ne défait pas l'envoi — le
 * sticker est déjà marqué cité, il ne peut plus partir avec un retrait — et se journalise.
 */
export async function recordMessageStickerCitation(
  prisma: PrismaClient,
  citation: StickerCitationToRecord | null,
  message: { readonly id: string; readonly conversationId: string },
): Promise<void> {
  if (citation === null) return;
  try {
    const outcome = await new UserStickerCitations({ prisma }).record({
      stickerId: citation.stickerId,
      subject: { kind: 'message', conversationId: message.conversationId, messageId: message.id },
    });
    if (outcome.kind !== 'recorded' && outcome.kind !== 'already-recorded') {
      logger.warn('sticker citation not recorded', { messageId: message.id, outcome: outcome.kind });
    }
  } catch (error) {
    logger.error('sticker citation failed', error as Error);
  }
}
