/**
 * Ce que l'éventail remet à `NotificationService.createMessageNotification` —
 * extrait du service (hors budget de taille) pour qu'un champ s'y ajoute sans
 * le grossir.
 */
import type { Prisma } from '@meeshy/shared/prisma/client';
import type { AttachmentTranslationTrack } from '@meeshy/shared/types/attachment-audio';
import type { NotificationContentDetail } from '@meeshy/shared/types/notification-content-detail';
import type {
  NotificationActorProfile,
  NotificationAttachmentSummary,
  PreviewPrismBasis,
} from './notification-preview';
import type { RecipientContext } from './recipientContexts';

export const MESSAGE_NOTIFICATION_CONVERSATION_SELECT = { title: true, type: true, avatar: true, encryptionMode: true } as const;
export type MessageNotificationConversation = Prisma.ConversationGetPayload<{ select: typeof MESSAGE_NOTIFICATION_CONVERSATION_SELECT }>;

/**
 * `voicemail` (#21180) : la pièce est une messagerie ADMISE à la liaison. Absent,
 * c'est un `new_message` — la ligne d'un message ordinaire reste celle d'hier.
 */
export type MessageNotificationType = 'new_message' | 'voicemail';

export type MessageNotificationParams = {
  recipientUserId: string;
  senderId: string;
  messageId: string;
  conversationId: string;
  messagePreview: string;
  hasAttachments?: boolean;
  attachmentCount?: number;
  firstAttachmentType?: 'image' | 'video' | 'audio' | 'document' | 'text' | 'code';
  firstAttachmentFilename?: string;
  firstAttachmentFileSize?: number | null;
  firstAttachmentDuration?: number | null;
  firstAttachmentWidth?: number | null;
  firstAttachmentHeight?: number | null;
  /** Résumé léger de TOUS les attachments, dans l'ordre d'envoi. Le 1er est
   *  affiché en média inline, les suivants sont agrégés en badges `+N` par
   *  type dans le corps de la notification. */
  attachments?: ReadonlyArray<NotificationAttachmentSummary>;
  /** URL accessible publiquement pour le 1er attachment (image/audio/video).
   *  L'extension iOS télécharge ce fichier et le rend en UNNotificationAttachment
   *  natif (waveform pour audio, preview pour image, thumbnail pour video). */
  firstAttachmentUrl?: string;
  /** MIME type du 1er attachment, ex. `audio/m4a`, `image/jpeg`, `video/mp4`.
   *  Utilisé par l'extension pour choisir le UTI typeHint correct. */
  firstAttachmentMimeType?: string;
  /** #14309 — `firstAttachmentUrl` désigne la VIGNETTE d'une image, pas le fichier. */
  firstAttachmentIsThumbnail?: boolean;
  /** #10641 — l'identité de la pièce jointe, pour rapporter une écoute faite depuis la notification. */
  firstAttachmentId?: string;
  /**
   * Les pistes TRADUITES de la première pièce jointe, par langue — cycle 128.
   * Élues par la langue du texte SERVI, cf. {@link servedAttachmentMedia}.
   * Absentes (cas de l'écrasante majorité) : l'original est attaché.
   */
  attachmentTracks?: Readonly<Record<string, AttachmentTranslationTrack>>;
  encryptedContent?: string;
  notificationLocKey?: string;
  /** #8857 — le détail du contenu, retenu par l'éventail dès que le média ne voyage pas. */
  contentDetail?: NotificationContentDetail;
  /**
   * Ce que `messagePreview` EST, donc ce qui le traduit — cf.
   * {@link PreviewPrismBasis}. Défaut : `message-content` (cas nominal).
   * L'éventail, qui a COMPOSÉ l'aperçu, est le seul à savoir le dire.
   */
  previewBasis?: PreviewPrismBasis;
  /** Identité d'acteur déjà résolue — cf. `NotificationActorProfile`. */
  senderProfile?: NotificationActorProfile;
  notificationType?: MessageNotificationType;
  /** La conversation que l'éventail vient de lire, la même pour tous (#26453). Absente : relue ici. */
  conversation?: MessageNotificationConversation;
  /** Langue et préférences du destinataire, lues en lot (#26453). Absentes : relues pour lui seul. */
  recipientContext?: RecipientContext;
};
