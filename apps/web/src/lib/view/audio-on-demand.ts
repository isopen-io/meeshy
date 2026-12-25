import { sharedTranslationServerReadsMessage } from '@meeshy/shared/utils/shared-translation-eligibility';

import type { Attachment, Message } from '@/lib/api/types';

/**
 * CE QUE LE LECTEUR AUDIO A OBTENU À LA DEMANDE (#9256) — miroir de
 * `localTranscription` d'`AudioFullscreenView` iOS : une transcription demandée
 * au serveur, GREFFÉE sur la pièce avant la descente du Prisme (`electAudio`),
 * jamais à côté. Ce que la passerelle a servi gagne toujours. Une traduction se
 * demande par la feuille du message (#26318) et arrive par le fil.
 */
export type SuppliedTranscription = NonNullable<Attachment['transcription']> | null;

export function withSupplied(attachment: Attachment, supplied: SuppliedTranscription): Attachment {
  return attachment.transcription != null || supplied === null ? attachment : { ...attachment, transcription: supplied };
}

/**
 * « TRANSCRIRE » N'EST OFFERT QUE SI LE SERVEUR PEUT LIRE LE VOCAL (#10700) —
 * loi 4 : un contrôle existe s'il a un effet. La passerelle refuse la demande
 * pour un message qu'elle ne lit pas (bout en bout) et n'en connaît ni
 * l'identifiant ni la pièce tant que l'envoi est local (`cid_…`, aperçu
 * `blob:`) : le geste serait voué au refus. Un hôte qui ne connaît pas le
 * message (aucun) garde l'offre, comme avant.
 */
export function transcriptionOffered(params: {
  readonly attachment: Pick<Attachment, 'id' | 'fileUrl'>;
  readonly message?: Pick<Message, 'id' | 'isEncrypted' | 'encryptionMode'> | undefined;
  readonly conversationEncryptionMode?: string | null | undefined;
}): boolean {
  const { attachment, message } = params;
  if (attachment.id === '' || attachment.id.startsWith('cid_') || attachment.fileUrl.startsWith('blob:')) return false;
  if (message === undefined) return true;
  if (message.id.startsWith('cid_')) return false;
  return sharedTranslationServerReadsMessage({
    conversationEncryptionMode: params.conversationEncryptionMode,
    messageIsEncrypted: message.isEncrypted,
    messageEncryptionMode: message.encryptionMode,
  });
}
