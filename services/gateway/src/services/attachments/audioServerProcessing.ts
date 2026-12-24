import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { ConsentValidationService } from '../ConsentValidationService';

/**
 * Le refus d'un vocal que le serveur ne traite pas. Neutre exprès : il ne nomme ni un réglage ni une personne, parce
 * que celui de l'auteur ne regarde pas l'appelant.
 */
export const AUDIO_NOT_PROCESSABLE = {
  code: 'AUDIO_NOT_PROCESSABLE',
  message: 'This audio cannot be processed by the server',
} as const;

/**
 * Le serveur peut-il traiter ce vocal, du côté de son auteur ? La même règle que le traitement automatique à l'envoi
 * (`MessageTranslationService.processAudioAttachment`) : l'auteur du message qui le porte accepte la transcription.
 * Une pièce pas encore envoyée n'appartient qu'à l'appelant, et un auteur sans compte n'a aucun réglage à lire.
 * Une lecture en échec se propage : elle ne vaut pas accord.
 */
export async function audioProcessableForAuthor(
  prisma: PrismaClient,
  params: { readonly attachmentId: string; readonly requesterUserId: string },
): Promise<boolean> {
  const attachment = await prisma.messageAttachment.findUnique({
    where: { id: params.attachmentId },
    select: { message: { select: { sender: { select: { userId: true } } } } },
  });
  const authorUserId = attachment?.message?.sender?.userId;
  if (!authorUserId || authorUserId === params.requesterUserId) return true;
  return (await new ConsentValidationService(prisma).getConsentStatus(authorUserId)).canTranscribeAudio;
}
