import { isEndToEndAttachment } from '@meeshy/shared/types/e2ee-attachment';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { isEndToEndMode } from './e2eePlaintextAdmission';
import { isAdmittedVoicemail } from '@meeshy/shared/utils/voicemail';
import { MESSAGE_ATTACHMENT_ORDER } from '../attachments/attachmentIncludes';
import {
  maskedAttachment,
  protectedPreview,
  type NotificationActorProfile,
  type NotificationAttachmentSummary,
  type PreviewPrismBasis,
} from '../notifications/notification-preview';
import { contactCardNameFromFileName, isContactCardAttachment } from '@meeshy/shared/utils/vcard';
import { deviceEnvelopeForPush } from '../messages/push-envelope-protection';
import {
  transcriptTranslationTexts,
  transcriptTranslationTracks,
} from '@meeshy/shared/types/attachment-audio';
import { getSharedNotificationService } from '../notifications/notification-service-registry';
import { resolveContentDetail, shareLinkInviteLookup } from '../notifications/content-detail';
import {
  retractMessageNotifications,
  type RetractedNotificationAnnouncer,
} from './retractMessageNotifications';
import { readQuoteCascadeAudience } from './quoteCascade';
import { settleWithConcurrency } from '../../utils/settle-with-concurrency';
// La borne — et la mesure qui la justifie — vit avec le COÛT qu'elle borne
// (`createNotification`), pas avec l'éventail qui l'a mesurée la première
// (#17081). Elle n'est PAS réexportée d'ici : un ré-export ne traverse pas un
// double qui énumère ses clés à la main, et ce module est doublé partout.
import { MESSAGE_NOTIFICATION_CONVERSATION_SELECT } from '../notifications/message-notification-params';
import { loadRecipientContexts, RECIPIENT_CONTEXT_BATCH } from '../notifications/recipientContexts';
import { NOTIFICATION_FANOUT_CONCURRENCY } from '../notifications/notificationFanOutBudget';
import { pendingRequestUserIds } from './pendingMessageRequests';
import { departedAccountUserIds } from './departedAccounts';
import { officialAgentUserIds } from '../official-agent/exclusions';
import { listeningRegularRecipients } from './listeningRegularRecipients';
import { PARTICIPATION_VIVANTE } from '@meeshy/shared/utils/participation-vivante';
import { LINKED_READER_SELECT, withoutDeadShareLinks } from '../attachments/fileReaderAdmission';


export type { NotificationActorProfile };

export interface NotificationSenderIdentity {
  /** `User.id` pour un inscrit, `Participant.id` pour un anonyme. */
  readonly actorId: string;
  readonly isAnonymous: boolean;
  readonly profile: NotificationActorProfile;
}

/**
 * Le message tel que l'éventail le lit. Structural et minimal : les routes de
 * lien de partage ne construisent pas un `Message` Prisma complet.
 */
export interface FanOutMessage {
  readonly id: string;
  readonly messageType: string;
  readonly replyToId?: string | null;
  readonly isEncrypted?: boolean | null;
  readonly encryptionMode?: string | null;
  readonly isViewOnce?: boolean | null;
  readonly isBlurred?: boolean | null;
  readonly effectFlags?: number | null;
  readonly expiresAt?: Date | null;
  /** La durée DÉCLARÉE (secondes) — le suffixe de la bannière (#8344). */
  readonly ephemeralDuration?: number | null;
  readonly createdAt?: Date | null;
  readonly encryptedContent?: string | null;
  /** #8857 — `location`, `sticker`, `postReplyTo` : ce que la bannière DÉTAILLE. */
  readonly metadata?: unknown;
  readonly storyReplyToId?: string | null;
}

/**
 * La seule surface Prisma que l'éventail touche — sept délégués, énumérés pour
 * qu'un appelant sache exactement ce que cette unité lit, et pour qu'elle ne
 * puisse pas dériver vers des lectures qu'il n'aurait pas prévues.
 *
 * `Pick<PrismaClient, …>` plutôt qu'une interface structurale maison, comme
 * `runMessagePostSaveEffects` : les délégués générés portent des surcharges que
 * rien de recopié à la main ne satisfait, et les `select` restent typés par
 * Prisma plutôt que par une approximation.
 */
export type FanOutPrisma = Pick<
  PrismaClient,
  | 'participant'
  | 'user'
  | 'conversation'
  | 'message'
  | 'messageAttachment'
  | 'userConversationPreferences'
  | 'userCommunityPreferences'
  | 'userPreferences'
  | 'notification'
  | 'messageStatusEntry'
  | 'conversationShareLink'
>;

/**
 * Les trois créateurs que l'éventail appelle, en structural pour la même raison
 * que `FanOutPrisma`.
 *
 * Les retours sont déclarés parce qu'ils sont LUS : le compte rendu
 * (`onFanOut`) dit ce qui est réellement parti, donc il compte les créations
 * non nulles et le total rendu par le lot de mentions. Un `Promise<unknown>`
 * partout laissait l'éventail annoncer son audience à la place de son résultat.
 */
export interface MessageNotificationTarget {
  createReplyNotification(params: Record<string, unknown>): Promise<unknown>;
  createMentionNotificationsBatch(
    mentionedUserIds: string[],
    commonData: Record<string, unknown>,
    memberIds: string[]
  ): Promise<number>;
  createMessageNotification(params: Record<string, unknown>): Promise<unknown>;
}

/**
 * Best-effort plain-text extraction from an AttachmentTranscription blob.
 * Returns undefined if the structure isn't recognized — caller falls back
 * to the original preview. Used to inline voice-message transcripts in the
 * push body for Phase A rich notifications (Communication Notifications iOS).
 */
export function extractTranscriptionText(att: { transcription?: unknown } | null | undefined): string | undefined {
  if (!att?.transcription || typeof att.transcription !== 'object') return undefined;
  const t = att.transcription as Record<string, unknown>;
  if (typeof t.text === 'string' && t.text.trim().length > 0) return t.text.trim();
  if (Array.isArray(t.segments)) {
    const joined = t.segments
      .map(seg => (typeof seg === 'object' && seg && typeof (seg as Record<string, unknown>).text === 'string'
        ? (seg as Record<string, unknown>).text as string
        : ''))
      .join(' ')
      .trim();
    if (joined.length > 0) return joined;
  }
  return undefined;
}

/**
 * La langue dans laquelle le vocal a été PARLÉ, telle que Whisper l'a rendue.
 *
 * Elle concourt à son RANG dans le Prisme du lecteur (règle #3), et n'est
 * jamais un court-circuit : un prisme `['fr','es']` sur un vocal espagnol
 * traduit en français sert le FRANÇAIS. `null` quand la transcription ne la
 * porte pas — la descente traite alors toutes les langues du lecteur comme
 * servables par traduction, ce qui est le comportement sûr : au pire elle sert
 * une traduction vers une langue où le vocal était déjà, jamais une langue que
 * le lecteur ne lit pas.
 */
export function transcriptionLanguage(att: { transcription?: unknown } | null | undefined): string | null {
  if (!att?.transcription || typeof att.transcription !== 'object') return null;
  const language = (att.transcription as Record<string, unknown>).language;
  return typeof language === 'string' && language.trim() !== '' ? language.trim() : null;
}

/**
 * Qui est l'expéditeur, du point de vue d'une notification.
 *
 * Trois branches, et AUCUNE n'est une impasse pour un expéditeur réel :
 *
 *  1. `Participant` porteur d'un `userId` → l'acteur est l'utilisateur inscrit ;
 *  2. `Participant` ANONYME (`userId: null`, cf. `schema.prisma` — c'est le seul
 *     type d'expéditeur qu'un lien de partage produise) → l'acteur est le
 *     participant lui-même : son `displayName` et son `avatar` sont la seule
 *     identité qui existe, et ils suffisent à nommer une notification ;
 *  3. aucun `Participant` sous cet id → l'id est retenté comme `User.id`. Ce
 *     n'est pas une précaution : la route de lien authentifiée porte un
 *     participant SYNTHÉTIQUE `{ id: userId }` pour la conversation globale
 *     `meeshy`, et le chemin nominal tolérait déjà ce cas.
 *
 * La branche (2) est la correction de ce cycle. Avant elle, l'éventail faisait
 * `user.findUnique({ id: <Participant.id> })` — les espaces d'ObjectIds ne se
 * recoupant jamais, la lecture rendait `null` et TOUT l'éventail (réponse,
 * mentions, message régulier) était abandonné en silence. Un anonyme ne
 * notifiait donc personne, ni par lien ni par le chemin nominal.
 */
export async function resolveNotificationSender(params: {
  prisma: Pick<FanOutPrisma, 'participant' | 'user'>;
  senderParticipantId: string;
}): Promise<NotificationSenderIdentity | null> {
  const { prisma, senderParticipantId } = params;

  const participant = await prisma.participant.findUnique({
    where: { id: senderParticipantId },
    select: { userId: true, displayName: true, avatar: true },
  });

  if (participant && !participant.userId) {
    const name = participant.displayName ?? '';
    return {
      actorId: senderParticipantId,
      isAnonymous: true,
      profile: { username: name, displayName: name, avatar: participant.avatar ?? null },
    };
  }

  const actorId = participant?.userId ?? senderParticipantId;
  const user = await prisma.user.findUnique({
    where: { id: actorId },
    select: { username: true, displayName: true, avatar: true },
  });
  if (!user) return null;

  return {
    actorId,
    isAnonymous: false,
    profile: { username: user.username, displayName: user.displayName, avatar: user.avatar },
  };
}

const attachmentTypeOf = (mimeType?: string | null): 'image' | 'video' | 'audio' | 'document' =>
  mimeType?.startsWith('image/') ? 'image' :
  mimeType?.startsWith('video/') ? 'video' :
  mimeType?.startsWith('audio/') ? 'audio' : 'document';

/**
 * #14309 — le FICHIER qu'une bannière de message attache, et rien de plus
 * (décision porteur du 2026-11-01) : une image ne voyage plus qu'en VIGNETTE,
 * jamais en haute définition ; une vidéo, jamais (sa vignette part par
 * `contentDetail.videoThumbnailUrl`) ; un document, jamais. Un audio garde son
 * fichier : il ne se VOIT pas, et l'écoute depuis la notification (#10641)
 * s'adresse à lui.
 *
 * La vignette remplace le fichier : son type annoncé est celui d'une vignette
 * du serveur (JPEG), et aucune taille ne l'accompagne — celle de l'original
 * décrirait un autre fichier (cf. `servedAttachmentMedia`).
 */
function pushedAttachmentFile(first: { readonly mimeType?: string | null; readonly fileUrl?: string | null; readonly thumbnailUrl?: string | null } | undefined): {
  readonly firstAttachmentUrl?: string;
  readonly firstAttachmentMimeType?: string;
  readonly firstAttachmentIsThumbnail?: true;
} {
  const mime = first?.mimeType ?? '';
  if (mime.startsWith('audio/')) {
    return { firstAttachmentUrl: first?.fileUrl || undefined, firstAttachmentMimeType: mime || undefined };
  }
  if (mime.startsWith('image/') && first?.thumbnailUrl) {
    return { firstAttachmentUrl: first.thumbnailUrl, firstAttachmentMimeType: 'image/jpeg', firstAttachmentIsThumbnail: true };
  }
  return { firstAttachmentMimeType: mime || undefined };
}

type BannerAttachmentRow = {
  readonly mimeType?: string | null;
  readonly fileName?: string | null;
  readonly originalName?: string | null;
  readonly pageCount?: number | null;
  readonly lineCount?: number | null;
  readonly audioKind?: string | null;
};

/**
 * Ce qu'une pièce jointe DIT dans une bannière (#8122). Une carte de visite se
 * dit par son contact — le nom lu dans son nom d'ORIGINE, jamais le nom de
 * fichier STOCKÉ (`contact_<…>_<uuid>.vcf`), qui ne part plus avec l'annonce ;
 * `contact.vcf` quand aucun nom n'est lisible.
 */
function bannerAttachmentOf(att: BannerAttachmentRow): NotificationAttachmentSummary {
  if (!isContactCardAttachment({ mimeType: att.mimeType, fileName: att.originalName ?? att.fileName })) {
    return {
      type: attachmentTypeOf(att.mimeType),
      filename: att.fileName,
      mimeType: att.mimeType,
      originalName: att.originalName,
      pageCount: att.pageCount,
      lineCount: att.lineCount,
      ...(att.audioKind ? { audioKind: att.audioKind } : {}),
    };
  }
  const contactName = contactCardNameFromFileName(att.originalName);
  return { type: 'contact', filename: `${contactName ?? 'contact'}.vcf`, contactName };
}

/**
 * Un éventail, isolé de ses frères.
 *
 * Réponse, mentions et messages réguliers sont indépendants par construction —
 * leurs audiences se déduisent des ENTRÉES de la fonction, jamais du résultat
 * de l'éventail précédent. Ils partageaient pourtant un unique `try`, si bien
 * qu'une panne dans le premier annulait les deux suivants : un hoquet Mongo sur
 * la notification de réponse d'UNE personne faisait taire le message pour TOUTE
 * la conversation, mentions comprises — la famille qui perce pourtant toutes
 * les autres suppressions.
 *
 * L'erreur remontée NOMME l'éventail tombé et garde l'originale en `cause` :
 * sans elle, trois pannes distinctes arrivaient au même `onError` sous le même
 * libellé.
 */
async function runLot<T>(
  name: 'reply' | 'mentions' | 'regular' | 'retraction',
  onError: ((error: unknown) => void) | undefined,
  whenLost: T,
  run: () => Promise<T>
): Promise<T> {
  try {
    return await run();
  } catch (error) {
    onError?.(new Error(`Notification fan-out lot "${name}" failed`, { cause: error }));
    return whenLost;
  }
}

/**
 * Ce que TOUT message committé doit à ses destinataires quand ils ne regardent
 * PAS : la notification — ligne `Notification` en base, push APNs/FCM, et
 * événement in-app.
 *
 * Trois éventails, mutuellement exclusifs par destinataire et dans cet ordre de
 * priorité : réponse > mention > message régulier.
 *
 * Cette unité existe parce que l'obligation vivait sous DEUX niveaux de
 * `private` dans `MessageProcessor` (`triggerAllNotifications` ←
 * `handleMentionsAndNotifications` ← `saveMessage`). Les deux routes de lien de
 * partage contournent `MessagingService.handleMessage`, donc `MessageProcessor`
 * en entier : un message envoyé par lien ne produisait ni push, ni notification
 * in-app, ni ligne en base. Silence complet — pas une dégradation. Même défaut
 * et même remède qu'aux trois cycles précédents (`broadcastLinkMessage`,
 * `runMessagePostSaveEffects`, `emitUnreadCountsToRecipients`) : un point
 * d'appel public que tout écrivain peut atteindre.
 *
 * `validatedMentionUserIds` est OPTIONNEL et vaut `[]` par défaut, pour tout
 * écrivain qui n'a pas de mentions à déclarer. Les deux routes de lien, elles,
 * le remplissent : elles appellent `resolveMessageMentions` avant cet éventail
 * (cette phrase disait l'inverse et ne le dit plus — le trou a été bouché, la
 * note ne l'avait pas suivi). Un lot de mentions vide n'empêche ni la
 * notification de réponse ni celle de message régulier : c'est exactement la
 * dégradation gracieuse voulue.
 *
 * Best-effort de bout en bout — ne lève jamais. Le message est committé quand
 * cette fonction tourne ; une panne de notification ne doit pas transformer un
 * envoi réussi en 500. `onError` laisse l'appelant journaliser dans le contexte
 * de sa requête.
 */

export async function notifyMessageRecipients(params: {
  prisma: FanOutPrisma;
  notificationService: MessageNotificationTarget | null | undefined;
  message: FanOutMessage;
  senderParticipantId: string;
  conversationId: string;
  processedContent: string;
  validatedMentionUserIds?: readonly string[];
  onError?: (error: unknown) => void;
  /**
   * À qui annoncer les lignes qu'un rappel concurrent emporte. Même défaut et
   * même raison qu'`applyMessageRemovalEffects` : le service PARTAGÉ du
   * processus est le seul câblé avec `io`. Absent — worker, script, test — le
   * retrait a lieu quand même ; seule l'annonce est optionnelle.
   */
  retractionAnnouncer?: RetractedNotificationAnnouncer;
  /**
   * Compte-rendu de l'éventail, pour que l'appelant journalise dans SON
   * contexte. Même contrat que `onError` et que les trois unités sœurs : une
   * unité partagée ne choisit pas le logger de ses appelants.
   */
  onFanOut?: (summary: { mentions: number; regular: number; reply: boolean }) => void;
}): Promise<void> {
  const {
    prisma,
    notificationService,
    message,
    senderParticipantId,
    conversationId,
    processedContent,
    onError,
    onFanOut,
    retractionAnnouncer = getSharedNotificationService(),
  } = params;
  if (!notificationService) return;

  try {
    // #8630 — une réponse à ce qui est déjà MORT pour un membre (flamme-œil
    // consommée, éphémère échu, transitivement) est morte pour lui dès sa
    // naissance : aucune bannière ne lui annonce son texte.
    // #26183 — lecture impossible : on ne sait pas pour qui, donc aucune ne part.
    const { deaths: deadFor, complete } = await readQuoteCascadeAudience(prisma, message.replyToId);
    if (!complete) {
      onError?.(new Error('Notification fan-out withheld: quoted message deadlines unreadable'));
      return;
    }

    const conversation = await prisma.conversation.findUnique({
      where: { id: conversationId },
      select: {
        ...MESSAGE_NOTIFICATION_CONVERSATION_SELECT,
        communityId: true,
        participants: {
          // #20100 — la LOI, pas `isActive` nu. Cette lecture est l'AUDIENCE de
          // la bannière : `memberIds` en sort, et avec lui le lot `regular`, le
          // gate de la réponse (`memberIds.includes`) et le dénominateur du
          // compte rendu. Un membre actif-et-banni est exclu de
          // `conversation:<id>` (`AuthHandler`) et du REST
          // (`canAccessConversation`) — l'écran verrouillé était le SEUL canal
          // qui lui restait, et il portait le TEXTE du message. Dans une
          // conversation chiffrée, le § #17194 ci-dessous dit ce que ça coûte :
          // sa clé de session est par PAIR, rien ne la rote, donc l'ENVELOPPE
          // s'ouvre.
          //
          // Resserrer n'ouvre RIEN — et la raison écrite ici au premier jet
          // était FAUSSE, mesurée par l'audit adversarial du lot. Elle disait
          // que `validatedMentionUserIds` est borné en amont par
          // `MentionService.validateMentionPermissions`, « qui épelle
          // `PARTICIPATION_VIVANTE` depuis #14066 ». Il l'épelle en portées
          // `interlocutor` et `members` SEULEMENT : en portée `directory`
          // (conversation `public`, `global`, `broadcast`) il valide « tout
          // compte existant », sans filtre d'appartenance. Un banni-mais-actif
          // PEUT donc être un mentionné validé.
          //
          // Ce qui le retient est ce `where`, et rien d'autre : les TROIS lots
          // passent par lui. `regular` ne lit que `memberIds` ; le gate de
          // réponse exige `memberIds.includes(...)` ; et le lot de MENTIONS
          // reçoit `memberIds` en 3e argument de
          // `createMentionNotificationsBatch`, dont le filtre interne
          // (`if (!memberIds.includes(userId)) return false`) est sa porte
          // d'admission. `silenced` n'est donc pas la garde portante : c'est un
          // raffinement par-dessus une admission déjà bornée.
          //
          // > **Une raison qui nomme la mauvaise garde est pire qu'une absence
          // > de raison** : elle autorise le prochain lot à retirer celle qui
          // > porte. La jumelle de cette lecture sur le chemin d'ÉDITION
          // > (`messageMentions.ts`) portait la même phrase en DÉCISION
          // > d'inventaire, et là le trou était VIVANT.
          where: { ...PARTICIPATION_VIVANTE, type: 'user' },
          // #18910 — l'état du compte suit la lecture : un compte supprimé reste membre après la purge.
          //
          // #20897 (constat C6 de l'audit de #20906) — et `LINKED_READER_SELECT`,
          // la projection que la porte du LIEN exige, exportée PAR elle. Cette
          // lecture est l'AUDIENCE de la bannière et elle ne lisait AUCUN lien :
          // l'éventail ne franchissait donc aucune des portes que #20906 et
          // #20868 ont posées sur les autres canaux du même lecteur. Pour un
          // membre entré par un lien ÉCHU : plus de socket, plus d'octets,
          // aucune entrée de file… et le TEXTE du message sur son écran
          // verrouillé, plus la ligne `Notification` que le SDK iOS décode.
          //
          // C'est une PROJECTION sur une lecture qui a déjà lieu, pas une
          // requête : quatre colonnes d'un document déjà lu. Et la loi
          // court-circuite à ZÉRO requête de lien quand aucun membre n'est
          // entré par un lien, ce qui est le cas de presque toute conversation.
          select: {
            userId: true,
            messageRequestAt: true,
            user: { select: { isActive: true, deletedAt: true, username: true, role: true } },
            ...LINKED_READER_SELECT,
          },
        },
      },
    });
    if (!conversation) return;

    // #14107 (MSG-02, MIN-03) — une DEMANDE de message en attente ne sonne pas :
    // son destinataire la découvre dans sa boîte de demandes, ni bannière, ni
    // mention, ni réponse ne la lui annoncent.
    // Le prédicat est PARTAGÉ avec l'éventail de notification d'une ÉDITION
    // depuis #17074 : il était formulé ici et nulle part ailleurs, si bien que
    // l'édition laissait sonner ce que l'envoi taisait.
    const silenced = new Set<string>([
      ...deadFor.keys(),
      ...pendingRequestUserIds(conversation.participants),
      ...departedAccountUserIds(conversation.participants),
      ...officialAgentUserIds(conversation.participants),
    ]);
    const validatedMentionUserIds = (params.validatedMentionUserIds ?? []).filter((id) => !silenced.has(id));

    // Le contenu qu'un message PROTÉGÉ (éphémère, vue unique, flouté, chiffré)
    // est autorisé à montrer sur un écran verrouillé — jamais le contenu lui-même.
    //
    // #12518 — le chiffrement se lit sur le MODE DE LA CONVERSATION, pas sur les
    // seuls champs de la ligne : un message hérité, ou écrit par un chemin qui
    // n'a pas posé `encryptionMode`, ne rouvre pas l'écran verrouillé.
    const protectedOverride = protectedPreview({
      messageType: message.messageType,
      isEncrypted:
        message.isEncrypted === true
        || isEndToEndMode(message.encryptionMode)
        || isEndToEndMode(conversation.encryptionMode),
      isViewOnce: message.isViewOnce,
      isBlurred: message.isBlurred,
      effectFlags: message.effectFlags,
      expiresAt: message.expiresAt ?? null,
      ephemeralDuration: message.ephemeralDuration ?? null,
    });
    const notificationPreview = protectedOverride?.preview ?? processedContent;
    const notificationLocKey = protectedOverride?.locKey;
    // Cycle 122 — l'aperçu est-il le CONTENU du message, donc substituable par
    // sa traduction dans la bannière ? Un placeholder de protection ne l'est
    // pas : y substituer la traduction relâcherait le texte que la protection
    // masque. `Message.translations` ne traduisant que `Message.content`, c'est
    // ici — où l'on sait ce que l'aperçu montre — que la question se tranche.
    const previewIsProtectedPlaceholder = protectedOverride !== null;

    const sender = await resolveNotificationSender({ prisma, senderParticipantId });
    if (!sender) return;

    // #20897 — l'admission par le LIEN, appliquée ICI parce que c'est le site
    // UNIQUE dont les TROIS lots dépendent : `regular` ne lit que `memberIds`,
    // le gate de la réponse exige `memberIds.includes(...)`, et le lot de
    // MENTIONS reçoit `memberIds` en 3e argument de
    // `createMentionNotificationsBatch`, dont le filtre interne est sa porte
    // d'admission. Une garde posée sur l'un des trois se lirait comme posée sur
    // le SUJET et ne le serait que sur son CHEMIN (cycle 127).
    //
    // `silenced` reste calculé sur la liste ENTIÈRE : c'est une liste de REFUS,
    // donc la plus LARGE est la juste (§ « Une audience de diffusion lit la
    // participation VIVANTE », table des trois questions).
    const admittedParticipants = await withoutDeadShareLinks(prisma, conversation.participants, new Date());
    const memberIds = admittedParticipants
      .map(p => p.userId)
      .filter((id): id is string => id !== null && !silenced.has(id));

    // L'auteur du message auquel celui-ci répond, en `User.id`. Un auteur
    // anonyme n'a pas de ligne `Notification` possible : il reste `null`.
    let originalMessageAuthorUserId: string | null = null;
    if (message.replyToId) {
      const originalMessage = await prisma.message.findUnique({
        where: { id: message.replyToId },
        select: { senderId: true },
      });
      if (originalMessage?.senderId) {
        const originalAuthorPart = await prisma.participant.findUnique({
          where: { id: originalMessage.senderId },
          select: { userId: true },
        });
        originalMessageAuthorUserId = originalAuthorPart?.userId || null;
      }
    }

    // Phase A — fileUrl + transcription dans le select pour que le rich-push iOS
    // attache le média en natif (waveform audio, preview image, thumb vidéo).
    const attachments = await prisma.messageAttachment.findMany({
      where: { messageId: message.id },
      orderBy: MESSAGE_ATTACHMENT_ORDER,
      select: {
        // #10641 — l'identité sur laquelle la coque Android rapporte une écoute faite depuis la notification.
        id: true,
        mimeType: true, fileName: true, originalName: true, fileSize: true, duration: true,
        width: true, height: true, fileUrl: true, transcription: true,
        // Cycle 123 — les traductions de la TRANSCRIPTION, que la bannière d'un
        // vocal sert : elles vivent ici, jamais sur `Message.translations`.
        translations: true,
        // Les drapeaux de masquage de la PIÈCE JOINTE, distincts de ceux de son message (`maskedAttachment`).
        isViewOnce: true, isBlurred: true, effectFlags: true, encryptionMode: true,
        // #8857 — la vignette d'une VIDÉO, déjà en base : la bannière la montre.
        thumbnailUrl: true,
        // #14309 — ce que la synthèse du corps compte : pages d'un document, lignes d'un texte.
        pageCount: true, lineCount: true,
        // #21180 — une messagerie ADMISE (nature et appel posés à la liaison) s'annonce comme telle.
        audioKind: true, voicemailCallId: true,
      },
    });
    const voicemailType = attachments.some(isAdmittedVoicemail) ? { notificationType: 'voicemail' as const } : {};

    const first = attachments[0];

    // Cycle 125 — le média a-t-il le droit de VOYAGER ?
    //
    // Le cycle 124 a refermé le CORPS d'un message protégé ; une ligne plus bas,
    // dans le même objet, `firstAttachmentUrl` partait sans aucune condition. La
    // NSE iOS télécharge ce fichier et l'attache en `UNNotificationAttachment`
    // sans regarder `notificationLocKey` : une photo à VUE UNIQUE, FLOUTÉE,
    // ÉPHÉMÈRE ou CHIFFRÉE s'affichait donc ENTIÈRE sur l'écran verrouillé, sous
    // une bannière disant « 👁️ 🖼️ ». Aucun texte n'avait besoin de fuir pour
    // que le secret parte.
    //
    // La protection se lit aux DEUX niveaux qui la déclarent : celui du MESSAGE
    // (`protectedOverride`, déjà calculé pour le corps) et celui de la PIÈCE
    // JOINTE (`maskedAttachment`), que ce site ne lisait pas du tout.
    //
    // Retenu en BLOC, fichier ET étiquette : le nom de fichier est persisté dans
    // `metadata.attachments.firstFilename`, donc relu longtemps après que la
    // bannière a disparu — et le placeholder porte déjà l'icône de type
    // (`contentTypeIcon`), si bien que le corps ne perd rien à ce silence.
    // #10789 — un blob e2ee, n'importe laquelle des pièces, n'a rien à montrer : le serveur n'a que le chiffré.
    const mediaMayTravel = protectedOverride === null && !maskedAttachment(first) && !attachments.some(isEndToEndAttachment);

    // Cycle 125 bis — ce que le média donne au CORPS d'une bannière, et que les
    // TROIS éventails doivent recevoir : `buildMessageNotificationBodyI18n`
    // remplace un texte ABSENT par le libellé détaillé de la première pièce
    // jointe (« 🎵 Audio · 0:07 ») et suffixe les badges des suivantes. Sans
    // ces champs, répondre par un vocal ou mentionner quelqu'un sous une photo
    // sans légende poussait une bannière au corps VIDE, pendant que les autres
    // membres du fil recevaient la transcription.
    // Cycle 125 / #16551 — la garde ci-dessus décide si le média du message a le
    // droit de voyager ; elle ne dit RIEN des pièces 2..n. `maskedAttachment` le
    // dit chez elle : « le fail-closed de ce domaine vit dans l'appelant, qui
    // doit poser la question pour CHAQUE pièce et non pour la première ». Ce
    // site ne la posait que pour `first`, puis remettait la liste ENTIÈRE —
    // nature, nom de fichier, nom d'origine, pages, lignes, nom du contact — et
    // comptait les pièces masquées dans `attachmentCount`. Une photo ordinaire
    // suivie d'un PDF à VUE UNIQUE annonçait donc « 2 pièces » et le NOM du PDF.
    //
    // L'inventaire qui voyage est donc celui des pièces NON masquées. Le verdict
    // reste par pièce et ne s'élargit pas : une pièce masquée au rang 1 garde le
    // fail-closed EN BLOC de `mediaMayTravel` (`first` est alors masqué), parce
    // qu'un correctif de confidentialité ne doit jamais faire voyager plus qu'avant.
    const travellingAttachments = attachments.filter((att) => !maskedAttachment(att));

    const bannerMedia = mediaMayTravel
      ? {
          attachments: travellingAttachments.map(bannerAttachmentOf),
          firstAttachmentFileSize: first?.fileSize,
          firstAttachmentDuration: first?.duration,
          firstAttachmentWidth: first?.width,
          firstAttachmentHeight: first?.height,
        }
      : {};

    // Ce que seule la bannière d'un message SIMPLE porte : l'inventaire
    // dénormalisé dans `metadata.attachments` et le média inline du rich-push
    // (que la NSE télécharge et attache). Ni la réponse ni la mention n'en ont
    // d'usage aujourd'hui — cf. le suivi du lot.
    const richPushMedia = mediaMayTravel
      ? {
          hasAttachments: travellingAttachments.length > 0,
          attachmentCount: travellingAttachments.length,
          firstAttachmentType: attachmentTypeOf(first?.mimeType),
          firstAttachmentFilename: first ? bannerAttachmentOf(first).filename ?? undefined : undefined,
          ...pushedAttachmentFile(first),
          firstAttachmentId: first?.id || undefined,
        }
      : {};

    const attachmentInfo = { ...bannerMedia, ...richPushMedia };

    // #8857 — le DÉTAIL du contenu (position, contact, invitation, lien,
    // sticker, vignette vidéo, réponse à une story), sous le MÊME prédicat que
    // le média : une position ou une invitation est le contenu d'un message
    // protégé au même titre que sa photo. Lu UNE fois pour les trois lots ;
    // best-effort — un détail manquant appauvrit la bannière, il ne la tait pas.
    const contentDetail = mediaMayTravel
      ? await resolveContentDetail(
          {
            text: processedContent,
            metadata: message.metadata,
            storyReplyToId: message.storyReplyToId,
            firstAttachment: first,
          },
          shareLinkInviteLookup(prisma),
        ).catch(() => null)
      : null;
    const detailFields = contentDetail ? { contentDetail } : {};

    // Phase A — un vocal déjà transcrit affiche son texte sur l'écran verrouillé ;
    // le fichier reste attaché pour la lecture inline.
    //
    // Cycle 124 — et il ne l'affiche PAS quand le message est protégé. Cette
    // condition manquait : la transcription gagnait inconditionnellement sur le
    // placeholder que `protectedPreview` venait de composer, si bien qu'un vocal
    // ÉPHÉMÈRE / à VUE UNIQUE / FLOUTÉ / CHIFFRÉ poussait son texte transcrit
    // ENTIER sur l'écran verrouillé — exactement ce que la protection masque.
    //
    // Le cycle 123 a fermé le FIL de ce même message (sa traduction ne part
    // plus sur le canal push) et laissé le CORPS ouvert : le texte nu de la
    // transcription était déjà substitué à l'aperçu une couche PLUS HAUT que
    // toute déclaration de base. `previewIsProtectedPlaceholder` gouvernait
    // `previewBasis`, jamais l'aperçu lui-même — la protection était donc
    // ANNONCÉE par deux champs et APPLIQUÉE par aucun.
    //
    // Conséquence de forme, et elle n'est pas accessoire : `pushPreviewBasis`
    // ne peut plus élire `transcript` sur un message protégé, puisqu'il n'y a
    // plus de transcription à ce moment-là. La base retombe sur
    // `protected-placeholder`, et le second verrou (`notificationLocKey`) cesse
    // d'être la seule chose qui retienne la traduction du texte masqué.
    //
    // Cycle 125 — et `mediaMayTravel` porte la MÊME question un niveau plus
    // bas : la parole d'un vocal MASQUÉ à son propre niveau est son contenu,
    // exactement comme le fichier qui la porte. Un seul prédicat gouverne donc
    // les deux, sans quoi le texte repartirait par la porte que le fichier
    // vient de fermer.
    const firstAttachmentTranscript =
      mediaMayTravel && first?.mimeType?.startsWith('audio/')
        ? extractTranscriptionText(first as { transcription?: unknown })
        : undefined;
    const notificationPreviewForPush = firstAttachmentTranscript ?? notificationPreview;

    // Cycle 128 — la carte des PISTES traduites, jumelle du dépouillement du
    // TEXTE juste au-dessus. La MÊME colonne les porte : le cycle 123 n'en a
    // pris que la transcription, si bien que la bannière d'un vocal servait la
    // bonne langue en texte et attachait le fichier ORIGINAL en son.
    //
    // Le tri par langue se fait PAR DESTINATAIRE, chez le créateur, où le Prisme
    // est déjà descendu : ce site ne peut que remettre les candidates. Et il ne
    // les remet qu'au lot `regular`, seul porteur du média de rich-push (cf.
    // `richPushMedia` et la décision du cycle 125 bis).
    //
    // Gardé par `mediaMayTravel`, comme le fichier original et la transcription
    // : une piste traduite est le CONTENU d'un message protégé au même titre
    // que la parole dont elle sort. Sans cette condition, le lot rouvrirait par
    // une porte neuve exactement ce que le cycle 125 vient de fermer.
    const attachmentTracks =
      mediaMayTravel && first?.mimeType?.startsWith('audio/')
        ? transcriptTranslationTracks((first as { translations?: unknown }).translations)
        : undefined;

    // Cycle 123 — ce que l'aperçu EST décide de ce qui le traduit. Un
    // placeholder de protection n'a pas de source (et sa traduction ne doit pas
    // partir sur le fil non plus) ; une transcription a la SIENNE, sur
    // l'attachment. Le message reste le cas nominal.
    const previewBasis: PreviewPrismBasis = previewIsProtectedPlaceholder
      ? { kind: 'protected-placeholder' }
      : { kind: 'message-content' };
    const pushPreviewBasis: PreviewPrismBasis = firstAttachmentTranscript !== undefined
      ? {
          kind: 'transcript',
          source: {
            translations: transcriptTranslationTexts(
              (first as { translations?: unknown } | undefined)?.translations
            ),
            originalLanguage: transcriptionLanguage(first as { transcription?: unknown }),
          },
        }
      : previewBasis;

    // #17080 — l'ENVELOPPE de l'appareil, élue UNE fois pour les trois lots.
    //
    // Elle ne partait que sur `regular`, et pour la raison exacte du cycle 126 :
    // **elle ne compose aucune chaîne.** Ce n'est ni un texte, ni un
    // qualificatif de texte — c'est la charge que le LECTEUR déchiffre. On ne la
    // trouve donc pas en cherchant « qui compose ce corps ? », la question qui a
    // guidé les cycles 125 bis à 128.
    //
    // Conséquence mesurée : la NSE ne remplace le corps que si
    // `userInfo["encryptedContent"]` est non vide, et sa branche de repli
    // (`locKey`) exige `isEncryptedPush`, dérivé du MÊME champ. Avec `''`,
    // aucune des deux ne tire — une RÉPONSE ou une MENTION en conversation
    // chiffrée restait « 🔒 💬 » à vie, pendant qu'un message simple du même
    // fil arrivait déchiffré.
    //
    // Aucune audience n'est élargie : les destinataires de ces deux lots sortent
    // de `memberIds`, et ce sont exactement ceux que `regular` aurait servis si
    // `alreadyNotified` ne les en avait pas retirés.
    // Les cinq champs de protection sont ÉNUMÉRÉS ici parce que la garde les
    // exige : un appelant qui n'en dit rien ne compile pas (cf. le doc-comment
    // de `deviceEnvelopeForPush`). `FanOutMessage` les déclare optionnels, donc
    // la coercition vers `null` se fait AU SITE, visible, et non en silence
    // dans la garde.
    const deviceEnvelope = deviceEnvelopeForPush(
      {
        encryptedContent: message.encryptedContent,
        encryptionMode: message.encryptionMode,
        isViewOnce: message.isViewOnce ?? null,
        isBlurred: message.isBlurred ?? null,
        effectFlags: message.effectFlags ?? null,
        expiresAt: message.expiresAt ?? null,
        ephemeralDuration: message.ephemeralDuration ?? null,
      },
      conversation.encryptionMode,
    );

    // Les trois valeurs ci-dessous disent ce qui est réellement PARTI, pas ce
    // qui était visé — même règle de compte rendu que
    // `createMemberJoinedNotificationsBatch`. Une préférence ou une
    // panne écartent des destinataires sans que l'appelant doive le deviner ;
    // sans cela, un éventail entièrement tombé continuerait d'annoncer son
    // audience comme si elle avait été servie.

    // #17194 — l'auteur du message CITÉ est-il encore membre ?
    //
    // Les deux lectures qui décident de cette audience étaient ASYMÉTRIQUES, et
    // c'est l'asymétrie qui portait le défaut : `memberIds` vient de
    // `conversation.participants` sous `where: { isActive: true, type: 'user' }`,
    // quand le destinataire de la réponse vient d'un
    // `participant.findUnique({ where: { id: … } })` SANS aucun filtre. Un
    // auteur qui a quitté la conversation, en a été retiré, banni, ou dont la
    // participation a été désactivée par une action souveraine admin reste donc
    // résolu — et le lot `reply` le servait, seul des trois : le lot de mentions
    // pose la question (`NotificationService.createMentionNotificationsBatch`),
    // et `regular` ne lit que `memberIds`.
    //
    // Ce que ça coûtait AVANT ce cycle : une bannière `🔒 💬` et des métadonnées
    // (le défaut de métadonnées est HÉRITÉ, et il a son issue). Ce que ça
    // coûterait APRÈS : l'ENVELOPPE, que la clé de session de l'ex-membre ouvre
    // — elle est par PAIR, indépendante de la conversation, et rien ne la rote
    // quand quelqu'un part. Le texte entier d'un message écrit après son départ
    // s'afficherait sur son écran verrouillé.
    //
    // C'est pourquoi la garde part dans le MÊME lot que #17080 : l'audience
    // d'un éventail se vérifie AVANT de lui confier du contenu déchiffrable.
    const owesReplyNotification =
      !!originalMessageAuthorUserId &&
      memberIds.includes(originalMessageAuthorUserId) &&
      !silenced.has(originalMessageAuthorUserId) &&
      originalMessageAuthorUserId !== sender.actorId &&
      !validatedMentionUserIds.includes(originalMessageAuthorUserId);

    const reply = owesReplyNotification
      ? await runLot('reply', onError, false, async () => {
          const created = await notificationService.createReplyNotification({
            recipientUserId: originalMessageAuthorUserId,
            replierUserId: sender.actorId,
            messageId: message.id,
            conversationId,
            // Cycle 125 bis — le MÊME aperçu et la MÊME base que la bannière
            // d'un message simple. `notificationPreview` (l'original) laissait
            // le corps d'une réponse VIDE dès que le message n'avait pas de
            // texte : un vocal, une photo sans légende. Les deux valeurs sont
            // déjà gardées par `mediaMayTravel` — un message protégé retombe
            // sur son placeholder, ici comme là.
            messagePreview: notificationPreviewForPush,
            originalMessageId: message.replyToId!,
            senderProfile: sender.profile,
            messageExpiresAt: message.expiresAt ?? null,
            previewBasis: pushPreviewBasis,
            ...bannerMedia,
            ...detailFields,
            // Cycle 126 — la clé de PROTECTION, que seul le lot regular
            // recevait. Le cycle 125 bis a fait converger le TEXTE des trois
            // bannières ; celle-ci ne compose aucun texte, elle le QUALIFIE —
            // et c'est ce qui l'a laissée hors du lot. Elle vaut ici la
            // localisation cliente du placeholder et le second verrou de
            // `createNotification`.
            notificationLocKey,
            // #17080 — cf. `deviceEnvelope` : la charge que le LECTEUR ouvre.
            encryptedContent: deviceEnvelope,
          });
          return created != null;
        })
      : false;

    const mentions = validatedMentionUserIds.length > 0
      ? await runLot('mentions', onError, 0, () =>
          notificationService.createMentionNotificationsBatch(
            [...validatedMentionUserIds],
            {
              senderId: sender.actorId,
              senderProfile: sender.profile,
              // Cycle 125 bis — cf. `createReplyNotification` : le même aperçu,
              // la même base et le même résumé de média que la bannière d'un
              // message simple. Un mentionné sous une photo sans légende
              // recevait un corps vide.
              messageContent: notificationPreviewForPush,
              ...bannerMedia,
              ...detailFields,
              conversationId,
              messageId: message.id,
              // L'éventail tient déjà l'échéance du message : la transmettre
              // évite une relecture PAR MENTIONNÉ.
              //
              // #18030 — ce commentaire affirmait de plus que « `Message.
              // expiresAt` étant écrit à l'insertion et jamais modifié, cette
              // copie ne dérive pas ». C'est FAUX : quatre écrivains la
              // réécrivent après l'insertion, dont trois ne font que la
              // RAPPROCHER (`ephemeralCountdown`, `consumeAfterReadMessages`,
              // `captureNoticeRetention`). Ce qu'on passe ici est donc une
              // OBSERVATION, pas un fait : le lot la confronte à sa propre
              // relecture vivante (`servedMessageDeadline`), et sert la plus
              // proche des deux.
              messageExpiresAt: message.expiresAt ?? null,
              previewBasis: pushPreviewBasis,
              // Cycle 126 — cf. `createReplyNotification` : la clé de protection
              // qualifie l'aperçu que ce lot vient de recevoir.
              notificationLocKey,
              // #17080 — cf. `deviceEnvelope`. Le relais la RÉPAND
              // (`...banner`) : rien à recopier par mentionné.
              encryptedContent: deviceEnvelope,
            },
            memberIds
          )
        )
      : 0;

    // Les trois audiences se déduisent des ENTRÉES, jamais du résultat de
    // l'éventail précédent : `alreadyNotified` ne lit que l'auteur du message
    // cité et la liste de mentions validées. C'est ce qui rend l'isolement
    // ci-dessus fidèle — un éventail tombé ne déplace personne.
    const alreadyNotified = new Set<string>([sender.actorId, ...validatedMentionUserIds]);
    if (originalMessageAuthorUserId) alreadyNotified.add(originalMessageAuthorUserId);

    const candidateRegularRecipients = memberIds.filter(id => !alreadyNotified.has(id));

    const regular = await runLot('regular', onError, 0, async () => {
      const regularRecipients = await listeningRegularRecipients(
        prisma,
        { conversationId, communityId: conversation.communityId ?? null },
        candidateRegularRecipients,
        onError
      );
      if (regularRecipients.length === 0) return 0;

      // `allSettled` et non `all` : le destinataire dont la lecture de contexte
      // hoquette ne doit pas emporter le compte rendu de ses voisins, dont les
      // notifications sont déjà parties.
      // Débit BORNÉ (#10819) : cf. `NOTIFICATION_FANOUT_CONCURRENCY`.
      //
      // #26453 — par TRANCHES : la conversation est déjà lue, et ce qu'on sait
      // de chacun se lit en trois requêtes pour toute la tranche.
      const { participants: _audience, communityId: _community, ...bannerConversation } = conversation;
      const notifySlice = async (slice: readonly string[]) => {
        const contexts = await loadRecipientContexts(prisma, slice, conversationId);
        return settleWithConcurrency(slice, NOTIFICATION_FANOUT_CONCURRENCY, recipientUserId =>
          notificationService.createMessageNotification({
            conversation: bannerConversation,
            recipientContext: contexts.get(recipientUserId),
            recipientUserId,
            senderId: sender.actorId,
            senderProfile: sender.profile,
            messageId: message.id,
            conversationId,
            messagePreview: notificationPreviewForPush,
            encryptedContent: deviceEnvelope,
            notificationLocKey,
            // La transcription d'un vocal n'est PAS `Message.content` : ses
            // traductions vivent sur `MessageAttachment.translations`. Le cycle 122
            // s'en tenait à ne RIEN substituer ; le cycle 123 lui donne sa propre
            // source, et la bannière d'un vocal descend enfin le Prisme.
            previewBasis: pushPreviewBasis,
            ...attachmentInfo,
            ...detailFields,
            // Cycle 128 — les candidates de PISTE. L'élection est par lecteur, et
            // elle suit la langue du texte SERVI : cf. `servedAttachmentMedia`.
            attachmentTracks,
            ...voicemailType,
          })
        );
      };
      const results: PromiseSettledResult<unknown>[] = [];
      for (let start = 0; start < regularRecipients.length; start += RECIPIENT_CONTEXT_BATCH) {
        results.push(...(await notifySlice(regularRecipients.slice(start, start + RECIPIENT_CONTEXT_BATCH))));
      }

      // Un signalement pour tout l'éventail, pas un par destinataire : sur un
      // groupe large, une panne commune produirait autant de lignes de log que
      // de membres. La première cause suffit à la nommer.
      const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
      if (rejected.length > 0) {
        onError?.(new Error(
          `Notification fan-out lot "regular" lost ${rejected.length}/${regularRecipients.length} recipients`,
          { cause: rejected[0].reason }
        ));
      }

      return results.filter(r => r.status === 'fulfilled' && r.value != null).length;
    });

    onFanOut?.({ mentions, regular, reply });

    // Le rappel qui a couru CONTRE cet éventail.
    //
    // `applyMessageRemovalEffects` retire les notifications d'un message rappelé
    // en filtrant sur `messageId` : il emporte donc tout ce qui existe à
    // l'instant de son `deleteMany`. Ce qui naît APRÈS lui, il ne peut par
    // construction pas le voir — et une ligne `Notification` détient une COPIE
    // de l'extrait, qu'aucun filtre à la lecture ne rattrape.
    //
    // Une garde d'ADMISSION en tête d'éventail — celle que porte déjà
    // `createMessageNotification` — rétrécit cette fenêtre sans la fermer :
    // `deletedAt` peut être committé entre la relecture et la création. La
    // relecture d'APRÈS la ferme, elle, entièrement. Soit D l'instant du commit
    // de `deletedAt`, X celui du `deleteMany` du rappel (X > D, les effets
    // tournent après le commit), [c1..cn] nos créations, R cette relecture :
    //   - X > cn : le rappel voit toutes nos lignes, rien ne survit ;
    //   - X < cn : alors D < X < cn < R, donc R lit `deletedAt` et nous
    //     retirons nous-mêmes.
    // Aucun troisième cas.
    //
    // Placée ICI, après `onFanOut`, elle ne coûte rien au chemin de latence du
    // push — les notifications sont déjà parties — là où une garde d'admission
    // aurait allongé TOUS les envois d'un aller-retour.
    // La garde porte sur l'audience VISÉE, pas sur le compte rendu de ce qui
    // est parti : un créateur qui écrit sa ligne puis jette la laisserait
    // derrière lui avec un compteur à zéro. Un éventail sans aucun destinataire,
    // lui, n'a rien pu écrire — et ne paie donc pas la relecture.
    const attemptedFanOut =
      owesReplyNotification ||
      validatedMentionUserIds.length > 0 ||
      candidateRegularRecipients.length > 0;
    if (attemptedFanOut) {
      await runLot('retraction', onError, undefined, async () => {
        const live = await prisma.message.findUnique({
          where: { id: message.id },
          select: { deletedAt: true },
        });
        // `deletedAt` non nul est la preuve d'un rappel. Une ligne ABSENTE ne prouve
        // rien (un secondaire en retard en rend une), sauf si sa conversation est
        // effacée : la purge supprime les messages physiquement (#24284).
        const erasedWithConversation = live === null
          && (await prisma.conversation.findUnique({ where: { id: conversationId }, select: { deletedAt: true } }))?.deletedAt != null;
        if (!live?.deletedAt && !erasedWithConversation) return;

        await retractMessageNotifications(prisma, message.id, retractionAnnouncer);
      });
    }
  } catch (error) {
    onError?.(error);
  }
}
