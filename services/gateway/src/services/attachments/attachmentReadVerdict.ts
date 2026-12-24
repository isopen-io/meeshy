/**
 * Qui a le droit de lire une pièce jointe, et son message porteur rend-il
 * encore ses octets ? Source UNIQUE — extraite de `routes/attachments/download.ts`
 * (#4923) pour que `GET /attachments/:id` (les octets) et
 * `GET /attachments/:id/metadata` (transcription, traductions, URL) referment
 * la même porte plutôt que deux versions qui dérivent.
 *
 * Trois issues, et non deux — parce que « tu n'as pas le droit » et « ce
 * contenu n'existe plus » ne se répondent pas avec le même code :
 *
 *  - `allow`     — sert le contenu ;
 *  - `forbidden` — 403, l'appelant est étranger à la conversation ;
 *  - `gone`      — 404, le message porteur a été rappelé, a expiré, ou sa
 *                  brûlure de vue unique est consommée ; ou bien le contenu a
 *                  disparu pour CE lecteur (#9589) — décompte fini, flamme
 *                  après lecture consommée, vue unique ouverte.
 *
 * Le rattachement passe par le message : `messageId` → conversation →
 * participation. Une pièce jointe pas encore rattachée à un message (envoi en
 * cours) n'est lisible que par la personne qui l'a déposée — sauf le FOND commun
 * en cours d'une conversation, dont les membres lisent les octets (#26356,
 * `backgroundFileReading.ts`).
 *
 * L'APPARTENANCE SE JUGE AVANT LE CYCLE DE VIE, délibérément : un étranger
 * doit recevoir le même 403 qu'un message soit vivant ou détruit, sans quoi la
 * paire 403/404 lui apprendrait ce qu'il est advenu d'un contenu auquel il n'a
 * jamais eu accès.
 */
import type { FastifyRequest, FastifyReply } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { sendForbidden, sendNotFound } from '../../utils/response.js';
import { CARRIER_LIFECYCLE_SELECT, carrierMessageStillServesBytes } from './carrierMessageLifecycle';
import { READER_LIFECYCLE_MESSAGE_SELECT, readerStillReadsBytes } from './readerAttachmentLifecycle';
import { ADMITTED_FILE_READER_WHERE, withoutDeadShareLinks } from './fileReaderAdmission';
import { HISTORY_FLOOR_PARTICIPANT_SELECT, loadHistoryFloor } from '../historyFloor';
import { BACKGROUND_FILE_SELECT, backgroundReaderOf, readingOfBackgroundFile, type BackgroundFileQuestion } from './backgroundFileReading';

export type AttachmentReadVerdict = 'allow' | 'forbidden' | 'gone';

export async function resolveAttachmentReadVerdict(
  request: FastifyRequest,
  attachment: { messageId?: string | null; uploadedBy?: string | null; isViewOnce?: boolean | null },
  prisma: Pick<PrismaClient, 'message' | 'participant' | 'messageStatusEntry' | 'conversationShareLink'>
): Promise<AttachmentReadVerdict> {
  const authContext = (request as unknown as { authContext?: {
    isAuthenticated?: boolean; isAnonymous?: boolean; userId?: string; participantId?: string;
  } }).authContext;

  if (!authContext?.isAuthenticated) return 'forbidden';

  if (!attachment.messageId) {
    // Pas encore rattachée : seul le déposant y accède. Aucun porteur dont
    // hériter une échéance — l'envoi est en cours.
    const caller = authContext.participantId ?? authContext.userId;
    return Boolean(caller) && caller === attachment.uploadedBy ? 'allow' : 'forbidden';
  }

  // Le discriminant est le type d'identité : un participant anonyme muni
  // d'un jeton de session est authentifié lui aussi.
  const participantWhere = (conversationId: string) =>
    authContext.isAnonymous && authContext.participantId
      ? { id: authContext.participantId, conversationId }
      : { userId: authContext.userId, conversationId };

  return memberReadVerdict(prisma, {
    messageId: attachment.messageId,
    attachmentIsViewOnce: attachment.isViewOnce,
    participantWhere,
    now: new Date(),
  });
}

/**
 * Les OCTETS d'une pièce par son identifiant — l'original et sa miniature : la loi
 * ci-dessus, et le fond commun en cours pour les membres de sa conversation (#26356).
 * Traduire, transcrire ou analyser une pièce sans message reste à qui l'a envoyée :
 * ces portes appellent {@link resolveAttachmentReadVerdict}.
 */
export async function resolveAttachmentBytesVerdict(
  request: FastifyRequest,
  attachment: { id: string; messageId?: string | null; uploadedBy?: string | null; isViewOnce?: boolean | null },
  prisma: Pick<PrismaClient, 'message' | 'participant' | 'messageStatusEntry' | 'messageAttachment' | 'conversation' | 'conversationShareLink'>
): Promise<AttachmentReadVerdict> {
  const verdict = await resolveAttachmentReadVerdict(request, attachment, prisma);
  const reader = backgroundReaderOf(request);
  if (verdict !== 'forbidden' || attachment.messageId || !reader) return verdict;
  const file = await prisma.messageAttachment.findUnique({ where: { id: attachment.id }, select: BACKGROUND_FILE_SELECT });
  return file ? backgroundVerdict(prisma, { file, reader, now: new Date() }) : verdict;
}

const backgroundVerdict = async (prisma: Parameters<typeof readingOfBackgroundFile>[0], question: BackgroundFileQuestion): Promise<AttachmentReadVerdict> =>
  (await readingOfBackgroundFile(prisma, question)) === null ? 'forbidden' : 'allow';

/**
 * Le lecteur d'une ADRESSE SIGNÉE (#9600) : la même loi, le participant
 * venant de la signature au lieu de la session. Une `<img>` ou un lecteur
 * média n'envoient aucun jeton ; la signature, vérifiée en amont
 * (`readerFileSignature.ts`), est leur seule identité. La pièce est relue ici
 * — son message porteur, sa vue unique propre et sa marque de fond ne voyagent
 * pas dans l'adresse.
 */
export async function resolveSignedReaderVerdict(
  prisma: Pick<PrismaClient, 'message' | 'participant' | 'messageStatusEntry' | 'messageAttachment' | 'conversation' | 'conversationShareLink'>,
  input: { readonly attachmentId: string; readonly readerParticipantId: string; readonly now: Date }
): Promise<AttachmentReadVerdict> {
  const attachment = await prisma.messageAttachment.findUnique({
    where: { id: input.attachmentId },
    select: { ...BACKGROUND_FILE_SELECT, isViewOnce: true },
  });
  if (!attachment) return 'forbidden';
  if (!attachment.messageId) return backgroundVerdict(prisma, { file: attachment, reader: { participantId: input.readerParticipantId }, now: input.now });

  return memberReadVerdict(prisma, {
    messageId: attachment.messageId,
    attachmentIsViewOnce: attachment.isViewOnce,
    participantWhere: (conversationId) => ({ id: input.readerParticipantId, conversationId }),
    now: input.now,
  });
}

/**
 * La même loi pour un MESSAGE désigné directement, sans pièce jointe : un sticker de bibliothèque cité par
 * un message (#23143) se lit sous la règle des pièces jointes — appartenance admise, plancher d'historique,
 * vie du porteur, échéance de CE lecteur. `reader` dit la colonne : un compte par `userId`, un invité de lien
 * par sa participation.
 */
export async function resolveMessageReadVerdict(
  prisma: Pick<PrismaClient, 'message' | 'participant' | 'messageStatusEntry' | 'conversationShareLink'>,
  input: {
    readonly messageId: string;
    readonly reader: { readonly userId: string } | { readonly participantId: string };
    readonly now: Date;
  }
): Promise<AttachmentReadVerdict> {
  const reader = input.reader;
  return memberReadVerdict(prisma, {
    messageId: input.messageId,
    participantWhere: (conversationId) =>
      'participantId' in reader ? { id: reader.participantId, conversationId } : { userId: reader.userId, conversationId },
    now: input.now,
  });
}

/**
 * Le cœur commun : appartenance ACTIVE à la conversation du message, puis
 * plancher d'historique de CE lecteur (#18470), puis vie du porteur, puis
 * échéance de CE lecteur. L'appartenance d'abord, pour la raison écrite en tête
 * de fichier ; un message d'avant le plancher n'existe pas pour ce lecteur, donc
 * `gone`, comme le 404 que la liste et le détail lui rendent.
 */
async function memberReadVerdict(
  prisma: Pick<PrismaClient, 'message' | 'participant' | 'messageStatusEntry' | 'conversationShareLink'>,
  input: {
    readonly messageId: string;
    readonly attachmentIsViewOnce?: boolean | null;
    readonly participantWhere: (conversationId: string) => { conversationId: string; id?: string; userId?: string };
    readonly now: Date;
  }
): Promise<AttachmentReadVerdict> {
  const message = await prisma.message.findUnique({
    where: { id: input.messageId },
    // `deletedAt`/`expiresAt` voyagent avec `conversationId` : la garde de
    // cycle de vie ne coûte aucun aller-retour de plus.
    select: { conversationId: true, ...CARRIER_LIFECYCLE_SELECT, ...READER_LIFECYCLE_MESSAGE_SELECT }
  });
  if (!message) return 'forbidden';

  // #9600 / #9646 — le prédicat d'admission PARTAGÉ avec la remise des
  // adresses signées (`fileReaderAdmission.ts`) : actif, jamais banni, lien
  // d'entrée non échu.
  const found = await prisma.participant.findFirst({
    where: { ...input.participantWhere(message.conversationId), ...ADMITTED_FILE_READER_WHERE },
    // #20896 — `userId` est ce qui dit à la porte À QUI elle parle : la loi du
    // lien ne retire pas la même population selon la mort du lien. Sans cette
    // colonne, un lecteur sans compte passait pour un inscrit et gardait
    // l'accès aux octets après la fermeture de son lien. `joinedAt` et
    // `anonymousSession.shareLinkId` viennent déjà de
    // `HISTORY_FLOOR_PARTICIPANT_SELECT` : la loi est donc PRÉCISE ici — datée,
    // et avec le repli du lien d'entrée.
    select: { id: true, userId: true, ...HISTORY_FLOOR_PARTICIPANT_SELECT },
  });
  const [participant] = found ? await withoutDeadShareLinks(prisma, [found], input.now) : [];
  if (!participant) return 'forbidden';

  const floor = await loadHistoryFloor(prisma, participant);
  if (floor && message.createdAt < floor) return 'gone';

  // Le dernier maillon de la chaîne de destruction des cycles 92 à 94 : les
  // octets suivent la vie du message porteur. Cf. `carrierMessageLifecycle`.
  if (!carrierMessageStillServesBytes(message, input.now)) return 'gone';

  // #9589 — puis l'échéance de CE lecteur : son décompte, sa consommation
  // après lecture, sa vue unique ouverte. Cf. `readerAttachmentLifecycle`.
  const readerReads = await readerStillReadsBytes(prisma, {
    messageId: input.messageId,
    message,
    attachmentIsViewOnce: input.attachmentIsViewOnce,
    readerParticipantId: participant.id,
    now: input.now,
  });
  return readerReads ? 'allow' : 'gone';
}

/**
 * Un refus de cycle de vie rend le MÊME 404 que la route rendra une minute
 * plus tard, quand le balayage aura `unlink` le fichier — aucun client ne voit
 * son comportement changer selon qu'il arrive avant ou après.
 */
export function denyAttachmentRead(reply: FastifyReply, verdict: 'forbidden' | 'gone', notFoundError: string, message?: string) {
  return verdict === 'gone'
    ? sendNotFound(reply, notFoundError, message ? { message } : undefined)
    : sendForbidden(reply, 'Access denied to this attachment');
}
