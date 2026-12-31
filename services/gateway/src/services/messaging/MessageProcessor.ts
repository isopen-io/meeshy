/**
 * Message Processing Module
 * Handles message content processing, encryption, links, mentions, and persistence
 */

import * as path from 'path';
import { composeMessageEffectFlags, ephemeralSendFields } from './ephemeralSendFields';
import { copiedAttachmentFields } from './copiedAttachmentFields';
import { originField, resolveMessageOrigin } from './messageOrigin';
import { neutralizeVoicemailCandidates, settleVoicemailAttachments } from './voicemailAdmission';
import { resolveUploaderStamp } from '../attachments/uploaderIdentity';
import { exitProtectedCopy } from './copyExitProtection';
import type { ForwardImposition } from './forwardAdmission';
import { declaredReplyProtection } from './replyProtectionContagion';
import { assertPlaintextAdmitted, E2EE_CONTENT_PLACEHOLDER, type EncryptionRegime } from './e2eePlaintextAdmission';
import { admitSendUnderRegime } from './e2eeSendAdmission';
import { settleReplayedRow, settleSavedMessage, type SavedMessage } from './writtenRegimeSettlement';
import { createMessageWithEnvelopes } from './e2eeEnvelopePersistence';
import { reserveSealedPieces } from './e2eeSealedPieceReservation';
import { E2EE_ROW_ORIGINAL_LANGUAGE } from './e2eeRelayPayload';
import { atRestModeOf, sealsAtRest, sealTextAtRest } from './atRestWrite';
import { isSealedAtRest, isServerAtRestMode, revealAtRestWithQuote, servedClearAtRest, ServerAtRestUnavailableError } from './serverAtRest';
import { HYBRID_DEVICE_LAYER_METADATA_KEY, LIBSIGNAL_PROTOCOL, type E2EEDeviceLayerRequest, type E2EERelayRequest } from '@meeshy/shared/types/e2ee-directory';
import { PrismaClient, Message, type Prisma } from '@meeshy/shared/prisma/client';
import { TrackingLinkService } from '../TrackingLinkService';
import { processExplicitLinks } from './messageLinks';
import { linkTrackingAuthorOf, UNTRACKED_LINK_AUTHOR, type LinkTrackingAuthor } from './linkTrackingAuthor';
import { MentionService } from '../MentionService';
import { getEncryptionService } from '../EncryptionService';
import { gatewayEditCrypto, type AtRestEditCrypto } from './atRestEdit';
import { NotificationService } from '../notifications/NotificationService';
import {
  notifyMessageRecipients,
  type FanOutPrisma,
  type MessageNotificationTarget,
} from './messageNotificationFanOut';
import { resolveMessageMentions } from './messageMentions';
import { noteMessageInteractions } from '../relations/messageInteractions';
import { MessageTranslationService } from '../message-translation/MessageTranslationService';
import { AttachmentService } from '../attachments';
import { copyAttachmentsFromMessage } from './copyAttachments';
import { deriveMessageTypeForAttachments } from './attachmentMessageType';
import { attachmentFullSelect, attachmentSideContentSelect, attachmentSocketSelect, MESSAGE_ATTACHMENT_ORDER, QUOTED_VISUAL_ATTACHMENT_COUNT } from '../attachments/attachmentIncludes';
import { MESSAGE_SIDE_PROTECTION_SELECT, mediaSideContentMayTravel } from '../attachments/mediaSideContent';
import { ANONYMOUS_SENDER_NAME_SELECT } from './anonymousSenderNameSelect';
import { enhancedLogger, performanceLogger } from '../../utils/logger-enhanced';
import { shouldProcessAudioAttachment } from '../../utils/transcription';
import { capturePostReplyTo } from './capturePostReplyTo';
import { clientDeclaredMetadata } from './clientDeclaredMetadata';
import { E2EE_PLAINTEXT_LOCATION_WITHHELD } from '../location/sharedPlace';
import { LIVE_MESSAGE_MARK } from './liveMessage';
import { announcesAsBringReply, bornMaskedFor, bringMetadataOf, envelopesFor, notifyBringLinkReply } from './bringLinkedMessage';
import type { AdmittedBringLink } from '../bring/bringSendLink';
import { writtenHiddenFrom } from '../../socketio/maskedReaders';
import { unsetOrNull } from '../../utils/prisma-unset';
import { mapWithConcurrency } from '@meeshy/shared/utils/concurrency';
import { findContentWindowDuplicate } from './messageDedupProjection';
import { isUniqueViolation, resolveOwnReplayAfterUniqueViolation } from './uniqueViolationDedup';
import { MESSAGE_AUTHOR_USER_SELECT } from './messageAuthorSelect';
import type { SocketAttachmentRow } from '../../socketio/serializeAttachmentForSocket';
import { lazyFileKeyring } from '../attachments/atRest/atRestFileAccessFor';
import { prismaAtRestFileStore, type AtRestFileAccess } from '../attachments/atRest/atRestFiles';
import { contentDisappears, gatewaySealDeps, requireFileSealingKey, sealMessageAttachmentsAtRest, sendCarriesFiles } from './sealMessageAttachments';
import { discardMessageAfterCopyFailure, discardMessageAfterLinkFailure, sealLinkedFilesAtRest } from './attachmentFailureOutcome';

// Logger dédié pour MessageProcessor
const logger = enhancedLogger.child({ module: 'MessageProcessor' });

/**
 * Pistes audio dispatchées simultanément vers le translator. Assez pour tenir
 * le pipeline occupé, assez bas pour qu'un message de 199 vocaux ne le
 * submerge pas d'un coup.
 */
const AUDIO_DISPATCH_CONCURRENCY = 4;


type EncryptionMode = 'e2ee' | 'server' | 'hybrid';

/**
 * Encryption context for a message
 */
interface MessageEncryptionContext {
  isEncrypted: boolean;
  mode: EncryptionMode | null;
  encryptedContent: string | null;
  encryptionMetadata: Prisma.InputJsonValue | null;
}

export class MessageProcessor {
  private trackingLinkService: TrackingLinkService;
  private mentionService: MentionService;
  private readonly atRestCrypto: AtRestEditCrypto;
  private attachmentService: AttachmentService;
  private atRestFiles: AtRestFileAccess;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly notificationService?: NotificationService,
    private readonly translationService?: MessageTranslationService,
    atRestFiles?: AtRestFileAccess
  ) {
    this.trackingLinkService = new TrackingLinkService(prisma);
    this.mentionService = new MentionService(prisma);
    this.atRestCrypto = gatewayEditCrypto(prisma);
    this.attachmentService = new AttachmentService(prisma);
    this.atRestFiles = atRestFiles ?? { store: prismaAtRestFileStore(prisma), keyring: lazyFileKeyring(() => getEncryptionService(prisma)) };
  }

  /**
   * Traite les liens du contenu selon les règles suivantes (#9093) :
   * - Règle 1 : Markdown [texte](url) → contenu intact, suivi par la carte (cf. `buildRawUrlTrackingLinks`)
   * - Règle 2 : URLs brutes → contenu intact, suivies par la carte (cf. `buildRawUrlTrackingLinks`)
   * - Règle 3 : [[url]] → contenu intact, AUCUN suivi
   * - Règle 4 : <url> → force le tracking → m+token
   *
   * Le corps de ces quatre étapes vivait ICI, en second exemplaire complet de
   * `TrackingLinkService.processExplicitLinksInContent` : mêmes expressions
   * régulières, même réutilisation de token, ~90 lignes chacun. Deux copies
   * d'un algorithme ne restent pas d'accord — le correctif des séquences `$`
   * (replacer fonction) a dû être appliqué aux deux, séparément. Il n'y en a
   * plus qu'une, et l'envoi la traverse par la même unité que les deux chemins
   * d'édition.
   *
   * `createdBy` est un **`User.id`** — cf. `ExplicitLinkParams`. Ce chemin y
   * passait le `Participant.id` de l'expéditeur, d'un espace d'ids disjoint.
   */
  async processLinksInContent(
    content: string,
    conversationId: string,
    createdBy?: string,
    messageId?: string
  ): Promise<string> {
    return processExplicitLinks({
      trackingLinkService: this.trackingLinkService,
      content,
      conversationId,
      messageId,
      createdBy,
      onError: (error) => logger.error('[MessageProcessor] Error processing links', error),
    });
  }

  /**
   * Qui, derrière le participant expéditeur, a le droit de voir ses adresses
   * suivies — et au nom de quel `User.id` (`TrackingLink.createdBy`, contre
   * lequel `/tracking-links` liste « mes liens » ET autorise l'accès).
   *
   * Un invité anonyme n'est jamais suivi (#10286), et une lecture en échec non
   * plus : sans preuve d'un compte inscrit, le texte part tel qu'écrit.
   */
  private async resolveLinkTrackingAuthor(senderParticipantId: string): Promise<LinkTrackingAuthor> {
    try {
      const participant = await this.prisma.participant.findUnique({
        where: { id: senderParticipantId },
        select: { userId: true, type: true },
      });
      return linkTrackingAuthorOf(participant);
    } catch (error) {
      logger.error('[MessageProcessor] Error resolving link author', error);
      return UNTRACKED_LINK_AUTHOR;
    }
  }

  /**
   * Construit le mapping `{ url, token }` des URLs BRUTES d'un contenu pour
   * `metadata.trackingLinks` — rend le lien cliquable + tracé `/l/<token>` côté client
   * SANS réécrire le contenu (l'aperçu vidéo et l'URL lisible sont préservés).
   * Délègue à la source UNIQUE `TrackingLinkService.collectContentTrackingLinks`
   * (partagée avec posts/stories/commentaires). Jamais bloquant : le helper avale
   * toute erreur de tracking et retourne `[]`.
   */
  private async buildRawUrlTrackingLinks(
    content: string,
    conversationId: string,
    createdBy?: string
  ): Promise<Array<{ url: string; token: string }>> {
    return this.trackingLinkService.collectContentTrackingLinks({
      content,
      conversationId,
      createdBy,
    });
  }

  /**
   * Le chiffrement d'un message, décidé par le RÉGIME de sa conversation et par
   * lui seul : un `messageType` déclaré n'en dispense jamais (#12822 — un
   * `system` venu d'un client rangeait le clair dans une conversation
   * `server`/`hybrid`). Les avis de la passerelle ne passent pas par ici.
   */
  async getEncryptionContext(
    conversationId: string,
    content: string,
    knownRegime?: EncryptionRegime | null
  ): Promise<MessageEncryptionContext> {
    const conversation = knownRegime === undefined ? await this.readEncryptionRegime(conversationId) : knownRegime;

    // No encryption enabled
    if (!conversation?.encryptionEnabledAt || !conversation.encryptionMode) {
      return {
        isEncrypted: false,
        mode: null,
        encryptedContent: null,
        encryptionMetadata: null
      };
    }

    const mode = conversation.encryptionMode as EncryptionMode;

    // E2EE : l'appareil chiffre ; un texte en clair est REFUSÉ, jamais écrit (#9224, #11216).
    if (mode === 'e2ee') {
      assertPlaintextAdmitted({ encryptionMode: mode, plaintext: content });
      return {
        isEncrypted: false,
        mode: 'e2ee',
        encryptedContent: null,
        encryptionMetadata: null
      };
    }

    // #11381 — un mode que la passerelle ne sait pas chiffrer est REFUSÉ, comme
    // une clé absente : la conversation se croit chiffrée, rien ne s'y écrit en clair.
    if (!isServerAtRestMode(mode)) {
      logger.warn(`[MessageProcessor] Unknown encryption mode refused: ${mode}`);
      throw new ServerAtRestUnavailableError('unknown-mode');
    }

    const sealed = await sealTextAtRest({
      sealer: this.atRestCrypto,
      mode,
      conversationId,
      plaintext: content,
      preferredKeyId: conversation.serverEncryptionKeyId ?? null,
    });
    // Un message sans texte n'a rien à sceller : il se range non chiffré, mode gardé.
    if (!sealed) return { isEncrypted: false, mode: atRestModeOf(mode), encryptedContent: null, encryptionMetadata: null };
    return { isEncrypted: true, mode: sealed.mode, encryptedContent: sealed.encryptedContent, encryptionMetadata: sealed.encryptionMetadata };
  }

  /**
   * #11381 — une ligne LUE en base (rejeu d'un `clientMessageId`, doublon) et
   * sa citation, servies en clair comme la liste les sert.
   */
  revealStored<T extends Parameters<typeof revealAtRestWithQuote>[0]>(row: T): Promise<T> {
    return revealAtRestWithQuote(row, this.atRestCrypto);
  }

  private readEncryptionRegime(conversationId: string): Promise<EncryptionRegime | null> {
    return this.prisma.conversation.findUnique({
      where: { id: conversationId },
      select: { encryptionMode: true, encryptionEnabledAt: true, serverEncryptionKeyId: true }
    });
  }

  /**
   * Sauvegarde du message en base avec toutes les relations
   * Handles encryption based on conversation settings.
   *
   * Phase 4 §6.2 — when `clientMessageId` is supplied, the create is wrapped
   * in a `catch P2002` clause so concurrent retries with the same id resolve
   * to the same server record (idempotent dedup). The returned tuple
   * includes `isDuplicate: true` for hits — the caller skips broadcast and
   * post-processing for hits while still re-pushing translation if the
   * existing record's `translations` blob is empty (translator was down on
   * the first attempt).
   */
  async saveMessage(request: {
    conversationId: string;
    senderId: string;
    content: string;
    originalLanguage: string;
    messageType?: string;
    messageSource?: string;
    replyToId?: string;
    storyReplyToId?: string;
    forwardedFromId?: string;
    /** #9572 — le verdict d'`admitMessageForward` ; REQUIS avec `forwardedFromId` (`exitProtectedCopy`). */
    forwardImposes?: ForwardImposition | null;
    /** #9914, D7 — le verdict d'`admitMessageForward` : les pièces de la source à recopier ; `[]` n'en recopie aucune. */
    forwardCopySelection?: readonly string[];
    forwardedFromConversationId?: string;
    /**
     * Diffusion à plusieurs destinataires (pas un transfert) : copie
     * serveur des pièces jointes du message désigné, mêmes fichiers, sans
     * marque de transfert. Voir `handleAttachments` et `copyAttachments.ts`.
     */
    copyAttachmentsFromMessageId?: string;
    mentionedUserIds?: readonly string[];
    encryptedContent?: string;
    encryptionMetadata?: Prisma.InputJsonValue;
    attachmentIds?: readonly string[];
    isBlurred?: boolean;
    effectFlags?: number;
    expiresAt?: Date;
    /** Durée d'un éphémère en secondes (#7451) — le décompte part de la RÉCEPTION. */
    ephemeralDuration?: number;
    isViewOnce?: boolean;
    maxViewOnceCount?: number;
    clientMessageId?: string;
    /** Lieu partagé — champ dédié, jamais un `metadata` brut. Validé par `parseSharedPlace`. */
    location?: unknown;
    /** #24830 — carte d'un partage en direct, `{ durationMinutes }`. Validée par `admitMessageLiveLocation`. */
    liveLocation?: unknown;
    /** Sticker (#4823) — champ dédié, même doctrine. Validé par `parseMessageSticker`. */
    sticker?: unknown;
    /** #21177 — origine DÉCLARÉE du texte, résolue par `resolveMessageOrigin`. */
    origin?: unknown;
    /** Pièce NOMMÉE citée (#6164) — même doctrine : admise par `admitAttachmentReply`, forme gardée par `parseAttachmentReplyTo`. */
    attachmentReplyTo?: unknown;
    /** Envoi libsignal par appareil (#3706) : admis par `admitSendUnderRegime`, rangé avec sa ligne par `createMessageWithEnvelopes`. */
    e2eeRelay?: E2EERelayRequest;
    /** Couche appareil d'un envoi hybride (#14369) : admise comme `e2eeRelay`, à côté du clair scellé au repos. */
    deviceLayerRelay?: E2EEDeviceLayerRequest;
    /** #26050 — le Bring que ce message porte, ADMIS par `admitBringSend` ; jamais ce que le client a envoyé. */
    bringLink?: AdmittedBringLink;
  }): Promise<SavedMessage> {
    const since = new Date();
    // #11216, #12518 — refusé AVANT tout le reste ; `endToEnd` éteint les pipelines serveur.
    const { regime, carriesCiphertext, endToEnd, relay, deviceLayer } = await admitSendUnderRegime(this.prisma, request);

    const data = await exitProtectedCopy(this.prisma, await declaredReplyProtection(this.prisma, request));
    const corr: Record<string, any> = {
      clientMessageId: data.clientMessageId,
      conversationId: data.conversationId,
      senderId: data.senderId
    };

    // À qui appartiendront les liens de ce message : le `User.id` DERRIÈRE le
    // participant expéditeur, résolu UNE fois pour les deux chemins de tracking
    // (syntaxe explicite ci-dessous, URLs brutes plus bas). `Message.senderId`
    // est un `Participant.id` ; `TrackingLink.createdBy` est un `User.id`, et
    // c'est contre lui que `/tracking-links` autorise l'accès.
    //
    // La résolution est PAYÉE seulement si le texte porte une URL — un message
    // sans lien ne produit aucun `TrackingLink`, donc aucun propriétaire à
    // désigner. `containsLinks` couvre les deux syntaxes explicites autant que
    // les URLs brutes : `[[https://…]]` contient une URL.
    //
    // Un expéditeur non inscrit (invité anonyme, participant introuvable) ne
    // voit aucune adresse suivie (#10286) : ni réécriture, ni carte.
    // #11381 — au repos, aucune adresse ne se range en clair à côté du chiffré.
    const sealedAtRest = sealsAtRest(regime);
    // #13100 — ses fichiers seront scellés : sans clé, refusé AVANT l'écriture.
    if (sealedAtRest && sendCarriesFiles(request)) await requireFileSealingKey(this.atRestFiles, request.conversationId);
    const linkAuthor = !endToEnd && !sealedAtRest && this.containsLinks(data.content)
      ? await this.resolveLinkTrackingAuthor(data.senderId)
      : UNTRACKED_LINK_AUTHOR;

    // ÉTAPE 1: Traiter les liens AVANT de sauvegarder le message
    const processedContent = linkAuthor.tracked
      ? await performanceLogger.withTiming(
          'messaging.processLinks',
          () => this.processLinksInContent(data.content, data.conversationId, linkAuthor.userId, undefined),
          corr
        )
      : data.content;

    // ÉTAPE 2: Get encryption context for this message
    let encryptionContext: MessageEncryptionContext;

    if (carriesCiphertext) {
      // #12562 — un chiffré n'est admis QUE dans une conversation e2ee : le
      // mode de la ligne est celui de la conversation, jamais celui du client.
      encryptionContext = {
        isEncrypted: true,
        mode: 'e2ee',
        encryptedContent: data.encryptedContent,
        encryptionMetadata: data.encryptionMetadata
      };
    } else if (endToEnd) {
      // Le mode de la ligne est celui de la conversation, quel que soit le
      // `messageType` déclaré : l'éventail et la traduction le lisent.
      encryptionContext = { isEncrypted: false, mode: 'e2ee', encryptedContent: null, encryptionMetadata: null };
    } else {
      encryptionContext = await performanceLogger.withTiming(
        'messaging.encryptionContext',
        () => this.getEncryptionContext(
          data.conversationId,
          processedContent.trim(),
          regime
        ),
        corr
      );
    }

    const effectFlags = composeMessageEffectFlags(data);

    // Réponse à un post (status/story/reel/post) : GELER un snapshot du post
    // cité MAINTENANT, pendant qu'il existe encore. Sans ça, à l'expiration
    // (STATUS 1h / STORY 21h) la résolution live de `storyReplyToId` renvoie
    // null et la citation perd contenu + emoji mood + date + compteurs +
    // vignette. Le snapshot est rangé dans `metadata.postReplyTo` — réutilise
    // le champ `metadata Json?` existant (pas de colonne dédiée). Jamais en bout en bout (#26120) : son contenu voyage dans le chiffré.
    const postReplyTo = data.storyReplyToId && !endToEnd
      ? await capturePostReplyTo(this.prisma, data.storyReplyToId)
      : null;

    // Tracking des URLs brutes du message : mapping `url → token` rangé dans
    // `metadata.trackingLinks`. Le client rend le lien (texte + façade vidéo) vers
    // `/l/<token>` (capture du clic + redirection) tout en gardant l'URL/aperçu.
    // Ignoré pour les messages chiffrés (contenu vide côté serveur).
    const trackingLinks = encryptionContext.isEncrypted || !linkAuthor.tracked
      ? []
      : await this.buildRawUrlTrackingLinks(processedContent, data.conversationId, linkAuthor.userId);

    // Les blocs que le CLIENT déclare (`location`, `sticker`) passent par leurs
    // parseurs dédiés — jamais un `metadata` brut, cf. `clientDeclaredMetadata.ts`.
    // #12526 — en e2ee, un lieu en clair est retenu ; le message chiffré passe.
    const messageMetadata: Record<string, unknown> = {
      ...(deviceLayer ? { [HYBRID_DEVICE_LAYER_METADATA_KEY]: LIBSIGNAL_PROTOCOL } : {}),
      ...(postReplyTo ? { postReplyTo } : {}),
      ...(trackingLinks.length > 0 ? { trackingLinks } : {}),
      ...clientDeclaredMetadata(data, {
        endToEnd,
        onWithheld: (field) => logger.warn('plaintext block withheld from an end-to-end conversation', {
          code: E2EE_PLAINTEXT_LOCATION_WITHHELD, field, conversationId: data.conversationId,
        }),
      }),
      ...bringMetadataOf(request.bringLink),
    };

    // ÉTAPE 3: Créer le message avec le contenu traité et encryption.
    //
    // Phase 4 §6.2 — INSERT direct + catch P2002 atomique. Le findUnique
    // pré-INSERT n'est PAS atomique (deux requêtes concurrentes avec le
    // même clientMessageId passent toutes les deux le findUnique avant que
    // l'une INSERT et que l'autre échoue) — on s'appuie sur la contrainte
    // unique partielle MongoDB pour détecter le doublon en une seule
    // round-trip. Sur P2002 on relit l'existant et on flague isDuplicate.
    const messageData = {
      conversationId: data.conversationId,
      senderId: data.senderId,
      content: encryptionContext.isEncrypted ? (relay && !deviceLayer ? E2EE_CONTENT_PLACEHOLDER : '') : processedContent.trim(),
      // GW-12 (#18906) — en e2ee, la langue déclarée ne s'écrit pas : la ligne porte une constante.
      originalLanguage: endToEnd ? E2EE_ROW_ORIGINAL_LANGUAGE : data.originalLanguage,
      messageType: data.messageType || 'text',
      messageSource: data.messageSource || 'user',
      ...originField(resolveMessageOrigin({ declared: data.origin, forwarded: Boolean(data.forwardedFromId), messageSource: data.messageSource, hasText: processedContent.trim().length > 0 || carriesCiphertext, endToEnd })),
      replyToId: data.replyToId,
      storyReplyToId: data.storyReplyToId || null,
      ...(Object.keys(messageMetadata).length > 0
        ? { metadata: messageMetadata as Prisma.InputJsonValue }
        : {}),
      forwardedFromId: data.forwardedFromId,
      forwardedFromConversationId: data.forwardedFromConversationId,
      isEncrypted: encryptionContext.isEncrypted,
      encryptionMode: encryptionContext.mode,
      encryptedContent: encryptionContext.encryptedContent,
      encryptionMetadata: encryptionContext.encryptionMetadata,
      isBlurred: data.isBlurred || false,
      // #7451 — la DURÉE s'enregistre ; `expiresAt` devient interne.
      ...ephemeralSendFields({ ephemeralDuration: data.ephemeralDuration, expiresAt: data.expiresAt, isViewOnce: data.isViewOnce, effectFlags, durationBoundsAfterRead: data.durationBoundsAfterRead, now: new Date() }),
      effectFlags,
      isViewOnce: data.isViewOnce || false,
      maxViewOnceCount: data.maxViewOnceCount ?? null,
      ...LIVE_MESSAGE_MARK,
      ...bornMaskedFor(request.bringLink),
      ...(data.clientMessageId ? { clientMessageId: data.clientMessageId } : {})
    } as const;

    // #6910 — REPLI de déduplication, en amont de l'INSERT.
    //
    // La garde nominale est `(conversationId, clientMessageId)` quelques lignes
    // plus bas, et elle est correcte. Son angle mort est un producteur qui
    // REFABRIQUE sa clé à chaque ré-émission : la clé neuve ne matche rien, donc
    // la contrainte n'a rien à reconnaître. Mesuré en production le 2026-09-17 —
    // sur 28 groupes de messages dupliqués, 28 portaient une clé par copie et
    // AUCUN n'en partageait une.
    //
    // La sortie est celle du chemin P2002, à l'identique : on rend le message
    // EXISTANT avec `isDuplicate`, jamais une erreur. Les trois gardes
    // `!isDuplicate` des appelants sautent alors la re-diffusion, et
    // l'expéditeur voit son message — une seule fois.
    const alreadySent = await findContentWindowDuplicate({
      prisma: this.prisma,
      candidate: {
        conversationId: messageData.conversationId,
        senderId: messageData.senderId,
        // Le littéral d'un envoi libsignal n'est pas son contenu : deux messages chiffrés ne se confondent jamais.
        content: relay ? '' : messageData.content,
        ...(data.attachmentIds ? { attachmentIds: data.attachmentIds } : {}), carriesSticker: data.sticker != null
      },
      ...(data.clientMessageId ? { clientMessageId: data.clientMessageId } : {}),
      corr
    });

    if (alreadySent) {
      await settleReplayedRow(this.prisma, alreadySent); // #26064 — ligne récente par construction : le bout en bout refuse
      const servedDuplicate = await this.revealStored(alreadySent);
      return { ...servedDuplicate, isDuplicate: true, timestamp: alreadySent.createdAt } as Message;
    }

    let message: Message;
    let isDuplicate = false;
    // GW-05 (#18906) — un envoi relayé écrit sa ligne ET ses enveloppes dans UNE
    // transaction : la déduplication ci-dessous ne voit jamais l'une sans les autres.
    const writeMessageRow = (db: Pick<Prisma.TransactionClient, 'message'>) => db.message.create({
          data: messageData,
          include: {
            sender: {
              select: {
                id: true,
                displayName: true,
                avatar: true,
                type: true,
                nickname: true,
                userId: true,
                ...ANONYMOUS_SENDER_NAME_SELECT,
                user: { select: MESSAGE_AUTHOR_USER_SELECT }
              }
            },
            attachments: { orderBy: MESSAGE_ATTACHMENT_ORDER },
            replyTo: {
              include: {
                sender: {
                  select: {
                    id: true,
                    displayName: true,
                    avatar: true,
                    type: true,
                    nickname: true,
                    userId: true,
                    user: {
                      select: {
                        id: true,
                        username: true,
                        displayName: true,
                        firstName: true,
                        lastName: true,
                        avatar: true
                      }
                    }
                  }
                },
                // Parité avec le chemin REST (messages.ts) : le snapshot du
                // message cité doit porter ses pièces jointes, sinon l'aperçu
                // de citation n'affiche rien sur les messages reçus en socket.
                attachments: { select: attachmentFullSelect, orderBy: MESSAGE_ATTACHMENT_ORDER, take: 4 },
                // #9915 — le « +N » de la citation compte TOUTES ses tuiles.
                ...QUOTED_VISUAL_ATTACHMENT_COUNT
              }
            }
          }
        });
    // #10789 — les blobs scellés se rattachent dans la MÊME transaction, donc avant toute enveloppe remise.
    const sealedPieceIds = endToEnd ? data.attachmentIds ?? [] : [];
    const writeRelayedRow = async (tx: Prisma.TransactionClient) => {
      const written = await writeMessageRow(tx);
      await reserveSealedPieces(tx, { attachmentIds: sealedPieceIds, message: written });
      return written;
    };
    try {
      message = await performanceLogger.withTiming(
        'messaging.prismaMessageCreate',
        () => (relay ? createMessageWithEnvelopes(this.prisma, { writeMessage: writeRelayedRow, relay: envelopesFor(relay, request.bringLink) }) : writeMessageRow(this.prisma)),
        corr
      );
    } catch (e) {
      if (!isUniqueViolation(e) || !data.clientMessageId) {
        throw e;
      }
      // #19960 — `P2002` ne dit pas « tu as déjà envoyé ça », mais « la clé
      // est prise dans cette conversation ». Les trois suites possibles sont
      // dans `uniqueViolationDedup.ts`.
      const existing = await resolveOwnReplayAfterUniqueViolation({
        prisma: this.prisma,
        conversationId: data.conversationId,
        clientMessageId: data.clientMessageId,
        senderId: data.senderId,
        originalError: e,
        corr,
        logger,
      });
      message = await this.revealStored(existing);
      isDuplicate = true;
      logger.info('Idempotent dedup hit on clientMessageId', {
        conversationId: data.conversationId,
        clientMessageId: data.clientMessageId,
        messageId: existing.id
      });
    }

    // Stash the dedup flag on the message object so the caller can branch
    // on it (broadcast / translate decisions). The field is non-persistent
    // and only travels in-process.
    (message as Message & { isDuplicate?: boolean }).isDuplicate = isDuplicate;

    // #26064, #14643 — le régime relu APRÈS l'écriture, avant TOUT effet : refus et effacement, ou message né effacé.
    const written = { since, processedContent, trackingLinks, attachmentIds: data.attachmentIds, eraseAttachment: (id: string) => this.attachmentService.deleteAttachment(id) };
    const settled = await settleSavedMessage(this.prisma, message, { sealedByDevice: endToEnd, replayed: isDuplicate, written });
    if (settled.conversationObsoleted && !isDuplicate) return settled;

    if (isDuplicate) {
      // Skip side-effects on dedup hits: attachments are already linked,
      // tracking links and mentions/notifications were processed on the
      // first attempt. The translation re-push (if needed) is decided at
      // the caller level (`MessagingService.handleMessage`).
      return {
        ...message,
        timestamp: message.createdAt
      } as Message;
    }

    const corrWithMsg = { ...corr, messageId: message.id };

    // ÉTAPE 4: Gérer les attachments (Lier ou Copier pour forward). En e2ee, les
    // seules pièces admises sont des blobs, déjà rattachés avec la ligne (#10789).
    if (!endToEnd) await performanceLogger.withTiming(
      'messaging.handleAttachments',
      () => this.handleAttachments(data, message, { serverReads: !endToEnd && !request.bringLink?.hiddenFrom, sealsAtRest: sealedAtRest }),
      corrWithMsg
    );

    // ÉTAPE 4 bis: Rafraîchir les attachments en mémoire. `prisma.message.create`
    // a capturé `attachments: []` AVANT que `handleAttachments` ne fasse le
    // lien (`updateMany`/`create`), donc l'objet renvoyé ici porte un
    // tableau vide. Sans ce refresh, le broadcast `message:new` et la
    // réponse REST diffusent un message sans attachments — ce qui fait
    // disparaître les médias côté client (iOS écrase les attachments
    // optimistes avec `null`).
    const hasAttachmentLinks =
      (data.attachmentIds && data.attachmentIds.length > 0) ||
      Boolean(data.forwardedFromId) ||
      Boolean(data.copyAttachmentsFromMessageId);
    if (hasAttachmentLinks) {
      const refreshedAttachments = await performanceLogger.withTiming(
        'messaging.refreshAttachments',
        () => this.prisma.messageAttachment.findMany({
          where: { messageId: message.id }, select: attachmentSocketSelect, orderBy: MESSAGE_ATTACHMENT_ORDER // #7070 — repart TELLE QUELLE sur message:new/edited REST/ZMQ
        }),
        corrWithMsg
      );
      // #7028 (#7014) — cliquet de type À LA SOURCE : en aval, `Array.isArray`
      // érode `message.attachments` vers `any[]`, invisible au cliquet de
      // `serializeAttachmentForSocket`. Affectation-fantôme (pas d'annotation
      // du callback, qui érode `att.mimeType` requis plus bas) : un `select`
      // sans protection rougit ICI (TS2322).
      const _refreshedAttachmentsCarryProtection: readonly SocketAttachmentRow[] = refreshedAttachments;
      void _refreshedAttachmentsCarryProtection;
      (message as Message & { attachments: unknown[] }).attachments = refreshedAttachments;

      // ÉTAPE 4 ter: Dire ce QU'EST ce message, maintenant qu'on sait ce qu'il
      // porte. C'est le seul point du service où les pièces jointes FINALES
      // sont connues, quel que soit le chemin qui les a produites (liaison par
      // `attachmentIds`, copie de transfert, copie de diffusion) — donc le seul
      // endroit où la règle puisse être écrite UNE fois pour les trois.
      //
      // Elle ne l'était pour aucun des trois. Le client était censé fournir
      // `messageType`, et `SendMessageRequest` du SDK iOS n'a pas ce champ :
      // toute photo, vidéo ou note vocale partie d'iOS se persistait `'text'`,
      // et sa notification s'affichait au ballon texte (`contentTypeIcon`).
      //
      // La reprise EN MÉMOIRE compte autant que l'écriture : c'est cet
      // objet-là que lisent la notification (ÉTAPE 6) et `buildMessageNewPayload`.
      // Sans elle la colonne serait juste et le fil resterait faux. Mutation
      // assumée, comme celle d'`attachments` juste au-dessus et pour la même
      // raison — la ligne rendue par `create` a été prise avant que le message
      // ne soit complet.
      const derivedMessageType = deriveMessageTypeForAttachments({
        persistedMessageType: message.messageType,
        mimeTypes: refreshedAttachments.map((att) => att.mimeType),
      });
      if (derivedMessageType) {
        await this.prisma.message.update({
          where: { id: message.id },
          data: { messageType: derivedMessageType },
        });
        (message as Message & { messageType: string }).messageType = derivedMessageType;
      }
    }

    // ÉTAPE 5: Mettre à jour les liens de tracking avec le messageId (fire-and-forget)
    performanceLogger.withTiming(
      'messaging.trackingLinks',
      () => this.updateTrackingLinksWithMessageId(processedContent, data, message.id),
      corrWithMsg
    ).catch(err => logger.error('[MessageProcessor] trackingLinks update failed', err));

    // ÉTAPE 6: Traiter les mentions et déclencher TOUTES les notifications
    // (Mentions, Réponses, Messages réguliers)
    await performanceLogger.withTiming(
      'messaging.mentionsAndNotifications',
      () => this.handleMentionsAndNotifications(data, message, processedContent),
      corrWithMsg
    );

    // #11381 — l'expéditeur, `message:new` et la traduction reçoivent le CLAIR ;
    // la base n'a reçu que le chiffré (ÉTAPE 3) et la notification (ÉTAPE 6) son placeholder.
    const opened = isSealedAtRest(message) ? servedClearAtRest(message, processedContent.trim()) : message;
    const served = await this.revealStored(opened);
    return writtenHiddenFrom({ ...served, timestamp: message.createdAt } as Message, request.bringLink?.hiddenFrom);
  }

  /**
   * Gère l'association ou la copie des attachments pour un nouveau message
   */
  private async handleAttachments(
    data: {
      senderId: string;
      attachmentIds?: readonly string[];
      forwardedFromId?: string;
      forwardCopySelection?: readonly string[];
      copyAttachmentsFromMessageId?: string;
      conversationId: string;
    },
    message: Message,
    options: { readonly serverReads: boolean; readonly sealsAtRest: boolean }
  ): Promise<void> {
    const sealFiles = () => options.sealsAtRest
      ? sealMessageAttachmentsAtRest(gatewaySealDeps(this.prisma, this.atRestFiles), { messageId: message.id, conversationId: data.conversationId })
      : Promise.resolve();
    // Ce que chaque échec fait du message DÉJÀ écrit est une règle à part
    // entière — `attachmentFailureOutcome.ts` la porte, avec ses trois issues
    // et ce qui les sépare. Ici on ne lit que les verbes.
    const sealLinked = () => sealLinkedFilesAtRest(sealFiles, { messageId: message.id });

    // Diffusion à plusieurs destinataires (PAS un transfert) : copie SERVEUR
    // des pièces jointes du message désigné. Une copie manquée doit faire
    // ÉCHOUER l'envoi : sans elle le message créé n'a ni texte ni pièce
    // jointe — une bulle vide et irrécupérable chez TOUS les destinataires de
    // la diffusion.
    if (data.copyAttachmentsFromMessageId) {
      try {
        await copyAttachmentsFromMessage(this.prisma, {
          sourceMessageId: data.copyAttachmentsFromMessageId,
          targetMessageId: message.id,
          requesterParticipantId: data.senderId,
        });
      } catch (error) {
        await discardMessageAfterCopyFailure(this.prisma, { messageId: message.id });
        throw error;
      }
      await sealLinked();
      return;
    }

    // 1. Lier les attachments pré-uploadés. Le MÊME raisonnement que la
    //    diffusion ci-dessus, et il n'avait jamais été porté ici : la liaison
    //    vivait sous un `catch` qui journalise, donc une bulle VIDE partait
    //    annoncée « envoyée », et le rejeu la confirmait en dédup (#19956).
    if (data.attachmentIds && data.attachmentIds.length > 0) {
      // #21241 — neutralisées AVANT la liaison, promues après le jugement : la
      // raison entière est chez `neutralizeVoicemailCandidates`.
      const voicemailCandidates = await neutralizeVoicemailCandidates(this.prisma, { attachmentIds: data.attachmentIds });
      try {
        await this.attachmentService.associateAttachmentsToMessage(data.attachmentIds, message.id, message);
      } catch (error) {
        await discardMessageAfterLinkFailure(this.prisma, { messageId: message.id });
        throw error;
      }
      await settleVoicemailAttachments(this.prisma, { messageId: message.id, conversationId: message.conversationId, senderParticipantId: message.senderId, now: new Date(), candidates: voicemailCandidates })
        .catch(err => logger.error('[MessageProcessor] voicemail settlement failed', err));
      // #13100 — scellés AVANT le départ de l'audio et avant `message:new`.
      // Son échec ne descend PAS avec eux et n'emporte pas l'audio, qui n'a
      // aucun rattrapage là où le scellement en a un.
      await sealLinked();

      // Déclencher le traitement audio si nécessaire — jamais en e2ee (#12518).
      if (this.translationService && options.serverReads) {
        this.processAudioAttachments(data.attachmentIds, message.id, data.conversationId, data.senderId, { atRest: options.sealsAtRest || contentDisappears(message) })
          .catch(err => logger.error('[MessageProcessor] Audio processing failed', err));
      }
      return;
    }

    // 2. Copier les attachments si c'est un forward et qu'aucun nouvel
    //    attachment n'est fourni. `copyForwardedAttachments` absorbe ses
    //    propres erreurs par décision (une source disparue dégrade en message
    //    ordinaire) : rien ne lève ici, et le message reste.
    if (data.forwardedFromId) {
      await this.copyForwardedAttachments(data.forwardedFromId, message.id, data.senderId, data.forwardCopySelection);
      await sealLinked();
    }
  }

  /**
   * Copie les attachments d'un message original vers un nouveau message (Forward).
   *
   * `selection` est le verdict d'`admitMessageForward` (#9914, D7) : absent, tout
   * le lot ; présent, ces pièces-là dans cet ordre — `[]` ne lit ni ne recopie
   * rien (source chiffrée, contenu renvoyé par le client).
   */
  private async copyForwardedAttachments(
    originalMessageId: string,
    newMessageId: string,
    senderId: string,
    selection?: readonly string[]
  ): Promise<void> {
    try {
      if (selection !== undefined && selection.length === 0) return;
      const found = await this.prisma.messageAttachment.findMany({
        where: selection ? { messageId: originalMessageId, id: { in: [...selection] } } : { messageId: originalMessageId },
        orderBy: MESSAGE_ATTACHMENT_ORDER
      });
      const originalAttachments = selection
        ? selection.flatMap((id) => found.filter((att) => att.id === id))
        : found;

      if (originalAttachments.length === 0) return;

      const uploader = await resolveUploaderStamp(this.prisma, senderId);

      const createdAttachments = await Promise.all(
        originalAttachments.map((att, rank) =>
          this.prisma.messageAttachment.create({
            data: {
              ...copiedAttachmentFields(att, 'forward'),
              messageId: newMessageId, rank,
              forwardedFromAttachmentId: att.id,
              isForwarded: true,
              // #20113 / #20142 — l'EMPREINTE du transférant : son identité de
              // compte ET son anonymat, qui répondent à la même question.
              // Posée APRÈS `copiedAttachmentFields`, dont elle corrige le
              // `isAnonymous: false` inconditionnel — sans quoi un invité qui
              // transfère ne peut plus supprimer sa propre copie.
              ...uploader,
            }
          })
        )
      );

      // Le `messageType` n'est PLUS dérivé ici. Ce site en portait un second
      // exemplaire, manuscrit, et il divergeait de la règle canonique sur deux
      // points mesurés : il ne lisait que `createdAttachments[0]` (un lot
      // hétérogène s'annonçait donc du type de sa première pièce, quand la
      // règle dit `'file'`), et il ne connaissait que le préfixe `application/`
      // (une carte de visite `text/vcard`, un `.txt`, un MIME vide y
      // retombaient sur `'text'`, quand la règle dit « jamais 'text' »). Les
      // deux exemplaires avaient chacun leur témoin, et les deux témoins
      // exigeaient des réponses OPPOSÉES pour `text/plain`.
      //
      // `saveMessage` applique désormais `deriveMessageTypeForAttachments` sur
      // les pièces jointes RELUES, ce qui couvre ce chemin et les deux autres.
      logger.info(`[MessageProcessor] Copied ${createdAttachments.length} attachments for forward`);
    } catch (error) {
      logger.error('[MessageProcessor] Error copying forwarded attachments', error);
    }
  }

  /**
   * Envoie les audios au service de traduction pour transcription/clonage
   */
  private async processAudioAttachments(
    attachmentIds: readonly string[],
    messageId: string,
    conversationId: string,
    senderId: string,
    regime: { readonly atRest: boolean } = { atRest: false }
  ): Promise<void> {
    if (!this.translationService) return;

    try {
      const attachments = await this.prisma.messageAttachment.findMany({
        where: { id: { in: [...attachmentIds] } },
        select: { id: true, mimeType: true, fileUrl: true, filePath: true, duration: true, metadata: true, transcription: true, ...attachmentSideContentSelect, message: { select: MESSAGE_SIDE_PROTECTION_SELECT } }
      });

      // Idempotence : seuls partent les audios SANS transcription stockée, pour qu'un envoi rejoué
      // (retry outbox, REST+socket) ne relance pas le pipeline ML. Et jamais un vocal protégé :
      // son texte ne se produit qu'après son ouverture, à la demande (#21818).
      const audioAttachments = attachments.filter(att => shouldProcessAudioAttachment(att) && mediaSideContentMayTravel(att, att.message));
      const alreadyTranscribed = attachments.filter(
        att => att.mimeType?.startsWith('audio/') && !shouldProcessAudioAttachment(att)
      );
      if (alreadyTranscribed.length > 0) {
        logger.info(
          `[MessageProcessor] Skip ${alreadyTranscribed.length} audio déjà transcrit(s) — idempotence (message ${messageId})`
        );
      }

      // Resolve sender userId once (shared across all attachments)
      const senderParticipant = await this.prisma.participant.findUnique({
        where: { id: senderId },
        select: { userId: true }
      });
      const resolvedSenderId = senderParticipant?.userId || senderId;

      const uploadBasePath = process.env.UPLOAD_PATH || '/app/uploads';

      // Dispatch BORNÉ : un message peut porter jusqu'à
      // `MAX_ATTACHMENTS_PER_MESSAGE` (199) vocaux, et chaque dispatch ouvre un
      // pipeline ML (Whisper → NLLB → TTS). Un `Promise.all` nu les libérait
      // tous d'un coup sur le translator. Le pool garde le parallélisme utile
      // sans rafale.
      //
      // Chaque piste est isolée dans son propre try/catch : le pool s'arrête à
      // la première exception (sémantique `Promise.all`), donc sans cette garde
      // un audio illisible priverait de traitement toutes les pistes que son
      // worker n'a pas encore prises.
      const outcomes = await mapWithConcurrency(
        audioAttachments,
        AUDIO_DISPATCH_CONCURRENCY,
        async (audioAtt) => {
          let mobileTranscription: any = undefined;
          if (audioAtt.metadata && typeof audioAtt.metadata === 'object') {
            const metadata = audioAtt.metadata as any;
            if (metadata.transcription) {
              mobileTranscription = metadata.transcription;
            }
          }

          const audioPath = audioAtt.filePath ? path.join(uploadBasePath, audioAtt.filePath) : '';

          try {
            await this.translationService!.processAudioAttachment({
              messageId,
              attachmentId: audioAtt.id,
              conversationId,
              senderId: resolvedSenderId,
              senderIsGuest: senderParticipant?.userId === null,
              audioUrl: audioAtt.fileUrl || '',
              audioPath: audioPath,
              audioDurationMs: audioAtt.duration || 0,
              mobileTranscription: mobileTranscription,
              generateVoiceClone: true,
              modelType: 'medium',
              ...(regime.atRest ? { atRest: true } : {})
            });
            return true;
          } catch (error) {
            logger.error(
              `[MessageProcessor] Audio dispatch failed for attachment ${audioAtt.id} (message ${messageId})`,
              error as Error
            );
            return false;
          }
        }
      );

      const failedCount = outcomes.filter((dispatched) => !dispatched).length;
      if (failedCount > 0) {
        logger.warn(
          `[MessageProcessor] ${failedCount}/${audioAttachments.length} audio dispatch(es) failed (message ${messageId})`
        );
      }
    } catch (error) {
      logger.error('[MessageProcessor] Error processing audio attachments', error);
    }
  }

  /**
   * Met à jour les liens de tracking avec l'ID du message
   */
  private async updateTrackingLinksWithMessageId(
    processedContent: string,
    data: { conversationId: string; content: string },
    messageId: string
  ): Promise<void> {
    if (processedContent === data.content) return;

    try {
      const meeshyTokenRegex = /m\+([a-zA-Z0-9_-]{2,50})/gi;
      const matches = processedContent.matchAll(meeshyTokenRegex);

      for (const match of matches) {
        const token = match[1];
        try {
          // `messageId: null` n'appariait AUCUN lien : la réécriture appelle
          // `createTrackingLink` avec `messageId` encore indisponible, donc
          // omis, donc la colonne est ABSENTE du document — pas nulle.
          // L'attribution d'un lien à son message n'était jamais écrite sur ce
          // chemin. La garde reste nécessaire pour ne pas voler le lien qu'un
          // autre message de la conversation a déjà réclamé (un `TrackingLink`
          // est PARTAGÉ par URL, cf. `messageRemovalEffects.ts`).
          // Voir `utils/prisma-unset.ts`.
          await this.prisma.trackingLink.updateMany({
            where: {
              token,
              conversationId: data.conversationId,
              ...unsetOrNull('messageId')
            },
            data: { messageId }
          });
        } catch (updateError) {
          logger.error(`[MessageProcessor] Error updating messageId for token ${token}:`, updateError);
        }
      }
    } catch (error) {
      logger.error('[MessageProcessor] Error updating messageIds', error);
    }
  }

  /**
   * Traiter les mentions et déclencher TOUTES les notifications nécessaires
   * (Mentions, Réponses, Messages réguliers)
   */
  private async handleMentionsAndNotifications(
    data: { senderId: string; conversationId: string; mentionedUserIds?: readonly string[]; bringLink?: AdmittedBringLink },
    message: Message,
    processedContent: string
  ): Promise<void> {
    // #26050 — la sonnerie a prévenu : la bulle qui l'accompagne ne prévient pas une seconde fois.
    if (data.bringLink?.direction === 'sent' && !data.bringLink.unannounced) return;
    try {
      // 1. Gérer les mentions en DB (validation + création). Le court-circuit
      // « pas de `@`, pas de requête » vit dans l'unité, pas ici : c'est une
      // garde qu'un nouvel écrivain oublierait.
      const validatedMentionUserIds = await this.processMentionsInDB(data, message, processedContent);

      // Les cercles (#13932) : le FAIT du message compte pour la paire, jamais son contenu.
      const counted = message as Message & {
        sender?: { userId?: string | null } | null;
        replyTo?: { sender?: { userId?: string | null } | null } | null;
        attachments?: ReadonlyArray<{ mimeType?: string | null }> | null;
      };
      noteMessageInteractions(this.prisma, {
        conversationId: data.conversationId,
        senderUserId: counted.sender?.userId ?? null,
        messageSource: message.messageSource,
        messageType: message.messageType,
        encryptionMode: message.encryptionMode,
        attachmentMimeTypes: (counted.attachments ?? []).map((attachment) => attachment.mimeType),
        replyToAuthorUserId: counted.replyTo?.sender?.userId ?? null,
        isStoryReply: Boolean(message.storyReplyToId),
        mentionedUserIds: validatedMentionUserIds,
      });

      // 2. Déclencher les notifications (Mentions, Réponses, Messages)
      if (this.notificationService) {
        // Fire-and-forget pour ne pas bloquer le retour API
        (announcesAsBringReply(data.bringLink, message)
          ? notifyBringLinkReply(this.prisma, this.notificationService, data.bringLink, data.conversationId)
          : this.triggerAllNotifications(message, data, processedContent, validatedMentionUserIds))
          .catch(err => logger.error('[MessageProcessor] Fire-and-forget notifications failed', err));
      }
    } catch (error) {
      logger.error('[MessageProcessor] Error in handleMentionsAndNotifications', error);
    }
  }

  /**
   * Valide et crée les mentions en base de données.
   *
   * Délègue à `resolveMessageMentions` : le corps vivait ici, `private` sous
   * `handleMentionsAndNotifications` (elle-même `private`), donc inatteignable
   * par tout écrivain hors de cette classe. Les deux routes de lien de partage
   * contournent `MessagingService` en entier — un `@alice` envoyé par lien ne
   * produisait ni ligne `Mention`, ni `validatedMentions`, ni notification de
   * mention.
   *
   * L'affectation en mémoire reste ici : ce sont les émetteurs socket de CETTE
   * classe qui relisent `message.validatedMentions` pour peupler leur payload.
   */
  private async processMentionsInDB(
    data: { senderId: string; conversationId: string; mentionedUserIds?: readonly string[] },
    message: Message,
    processedContent: string
  ): Promise<string[]> {
    const { validatedUserIds, validatedUsernames } = await resolveMessageMentions({
      prisma: this.prisma,
      mentionService: this.mentionService,
      message: {
        id: message.id,
        conversationId: data.conversationId,
        senderId: data.senderId
      },
      content: processedContent,
      explicitMentionedUserIds: data.mentionedUserIds,
      onError: (error) => logger.error('[MessageProcessor] Error processing mentions in DB', error)
    });

    if (validatedUsernames.length > 0) {
      (message as any).validatedMentions = [...validatedUsernames];
    }
    return [...validatedUserIds];
  }

  /**
   * Déclenche les notifications pour tous les types de destinataires.
   *
   * Délègue à `notifyMessageRecipients` : le corps vivait ici, `private` sous
   * `handleMentionsAndNotifications` (elle-même `private`), donc inatteignable
   * par tout écrivain hors de cette classe. Les deux routes de lien de partage
   * contournent `MessagingService` en entier — un message envoyé par lien ne
   * produisait ni push, ni notification in-app, ni ligne `Notification`.
   */
  private async triggerAllNotifications(
    message: Message,
    data: { senderId: string; conversationId: string },
    processedContent: string,
    validatedMentionUserIds: string[]
  ): Promise<void> {
    await notifyMessageRecipients({
      prisma: this.prisma as unknown as FanOutPrisma,
      notificationService: this.notificationService as unknown as MessageNotificationTarget | undefined,
      message,
      senderParticipantId: data.senderId,
      conversationId: data.conversationId,
      processedContent,
      validatedMentionUserIds,
      onError: (error) => logger.error('[MessageProcessor] Error triggering notifications', error),
      onFanOut: ({ mentions, regular, reply }) => logger.info(
        `[MessageProcessor] Notifications triggered for ${message.id}: ${mentions} mentions, ${regular} messages, reply=${reply}`
      ),
    });
  }

  /**
   * Extract mentions from content
   */
  extractMentions(content: string): string[] {
    return this.mentionService.extractMentions(content);
  }

  /**
   * Check if content contains links
   */
  containsLinks(content: string): boolean {
    return /https?:\/\/[^\s]+/.test(content);
  }
}
