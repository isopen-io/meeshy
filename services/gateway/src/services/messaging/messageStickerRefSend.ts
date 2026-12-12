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
import { PARTICIPATION_VIVANTE } from '@meeshy/shared/utils/participation-vivante';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { startupPackIndex, startupStickerPackRevisions } from '../packs/PackIndex';
import { markAdmittedSticker, stickerReferenceKind } from '../stickers/messageSticker';
import { markStickerCited } from '../stickers/StickerLibrary';
import { communityStickerPackRevisions, layeredStickerPackRevisions } from '../stickers/StickerPackRevisions';
import { admitStickerRef, STICKER_REF_REFUSALS, type StickerCitationToRecord, type StickerRefAdmissionDeps } from '../stickers/stickerRefAdmission';
import { UserStickerCitations } from '../stickers/UserStickerCitations';
import { mayReadUserSticker } from '../stickers/userStickerReadAccess';
import { E2EE_PLAINTEXT_REFUSED, E2EE_PLAINTEXT_STICKER_REFUSAL_MESSAGE, isEndToEndMode } from './e2eePlaintextAdmission';

const logger = enhancedLogger.child({ module: 'messageStickerRefSend' });

export const STICKER_MESSAGE_TYPE = 'sticker';

/** Un `messageType: 'sticker'` sans référence : le type ne se déclare pas sans son contenu. */
export const STICKER_TYPE_WITHOUT_REFERENCE = 'STICKER_TYPE_WITHOUT_REFERENCE';

const STICKER_SEND_REFUSAL_CODES: ReadonlySet<string> = new Set([
  ...Object.values(STICKER_REF_REFUSALS),
  STICKER_TYPE_WITHOUT_REFERENCE,
]);

/**
 * Le code est-il un refus DÉFINITIF d'un message sticker (#23422) ? Un transport le sert tel quel : c'est le seul
 * moyen pour le client de le distinguer d'une erreur passagère, qui rend le même statut sans code.
 */
export function isStickerSendRefusalCode(code: string | undefined): boolean {
  return code !== undefined && STICKER_SEND_REFUSAL_CODES.has(code);
}

export type StickerSendAdmission =
  | { readonly kind: 'send'; readonly request: MessageRequest; readonly citation: StickerCitationToRecord | null }
  | { readonly kind: 'refused'; readonly code: string; readonly message: string };

export type StickerSendDb = Pick<PrismaClient, 'conversation' | 'participant'>;

export type StickerSendInput = {
  readonly request: MessageRequest;
  readonly conversationId: string;
  readonly participantId: string;
};

/** Le texte lisible de chaque refus d'une référence, partagé par les messages, les commentaires et les scènes. */
export const STICKER_REF_REFUSAL_MESSAGES: Readonly<Record<string, string>> = {
  STICKER_REF_MALFORMED: 'Ce sticker est mal formé',
  STICKER_PACK_ITEM_UNKNOWN: 'Ce sticker n’existe pas dans la version de pack citée',
  STICKER_USER_UNAVAILABLE: 'Ce sticker n’est pas disponible',
};

const PRODUCTION_DEPS = new WeakMap<PrismaClient, StickerRefAdmissionDeps>();

/** Les dépendances de production, construites une fois par client Prisma. */
export function productionStickerRefAdmissionDeps(prisma: PrismaClient): StickerRefAdmissionDeps {
  const known = PRODUCTION_DEPS.get(prisma);
  if (known !== undefined) return known;
  const built = buildStickerRefAdmissionDeps(prisma);
  PRODUCTION_DEPS.set(prisma, built);
  return built;
}

/** Les versions servies (registre puis base), la bibliothèque, la loi de lecture. */
function buildStickerRefAdmissionDeps(prisma: PrismaClient): StickerRefAdmissionDeps {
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
  const refKind = stickerReferenceKind(request.sticker);
  if (refKind === null) {
    return declaresStickerType(request)
      ? { kind: 'refused', code: STICKER_TYPE_WITHOUT_REFERENCE, message: 'Un message sticker porte une référence de sticker' }
      : unchanged(request);
  }
  // Une référence d'emoji se prouve par sa clé : `parseMessageSticker` en reste la loi, sans lecture.
  if (refKind === 'emoji') return unchanged(request);
  // Un transfert ou une diffusion recopie sa SOURCE : la référence que le client y joint est ignorée, et
  // seul le descripteur hérité (l'alt projeté) part, comme avant #23142. Le transfert par référence est
  // un suivi.
  if (request.forwardedFromId || request.copyAttachmentsFromMessageId) {
    return unchanged(declaresStickerType(request) ? { ...request, messageType: undefined } : request);
  }
  // UNE référence, rien à côté : un lieu partagé n'accompagne pas un sticker.
  if (request.location !== undefined && request.location !== null) {
    return { kind: 'refused', code: STICKER_REF_REFUSALS.malformed, message: STICKER_REF_REFUSAL_MESSAGES[STICKER_REF_REFUSALS.malformed]! };
  }

  const regime = await db.conversation.findUnique({ where: { id: input.conversationId }, select: { encryptionMode: true } });
  if (isEndToEndMode(regime?.encryptionMode)) {
    return { kind: 'refused', code: E2EE_PLAINTEXT_REFUSED, message: E2EE_PLAINTEXT_STICKER_REFUSAL_MESSAGE };
  }

  const member = await db.participant.findFirst({ where: { id: input.participantId, ...PARTICIPATION_VIVANTE }, select: { userId: true } });
  // Un expéditeur qui n'est plus vivant (cache de participant périmé après un bannissement) ne cite rien.
  if (member === null) return { kind: 'refused', code: STICKER_REF_REFUSALS.unavailableUserSticker, message: STICKER_REF_REFUSAL_MESSAGES[STICKER_REF_REFUSALS.unavailableUserSticker]! };
  const senderLang = normalizeLanguageCode(request.originalLanguage?.trim() ?? '') ?? 'fr';
  const admission = await admitStickerRef(deps(), {
    sticker: request.sticker,
    sender: member.userId ? { kind: 'user', userId: member.userId } : { kind: 'participant', participantId: input.participantId },
    senderLang,
  });

  switch (admission.kind) {
    case 'not-a-reference':
      return unchanged(request);
    case 'refused':
      return { kind: 'refused', code: admission.code, message: STICKER_REF_REFUSAL_MESSAGES[admission.code] ?? 'Sticker refusé' };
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
