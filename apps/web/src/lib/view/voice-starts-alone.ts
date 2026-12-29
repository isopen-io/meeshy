import { maskedAttachment, type AttachmentProtectionFlags } from '@meeshy/shared/utils/attachment-protection';
import { contentExitLaw, type ContentExitSubject } from '@meeshy/shared/utils/content-exit-law';

/**
 * CE QUI NE SE LANCE JAMAIS SEUL (#26782) — un vocal éphémère, à vue unique ou
 * flouté attend un geste : le lire l'use, ou le révèle. Lu sur la loi de sortie
 * (`exportable`, qui ferme les deux flammes, la vue unique et le flou) et sur la
 * pièce elle-même. Le chiffrement n'en est pas : dans une conversation chiffrée
 * tous les vocaux le sont.
 */
export const startsAlone = ({
  message,
  attachment,
}: {
  readonly message: ContentExitSubject;
  readonly attachment: AttachmentProtectionFlags;
}): boolean => contentExitLaw(message).exportable && !maskedAttachment(attachment);
