/**
 * Messaging Service - Orchestrator
 * Main entry point for message handling with composition of validator and processor
 */

import { PrismaClient, Message } from '@meeshy/shared/prisma/client';
import type { ParticipantPermissions, AnonymousRightsOverride } from '@meeshy/shared/prisma/client';
import {
  ErrorCode,
  ErrorMessages,
  type MessageRequest,
  type MessageResponse
} from '@meeshy/shared/types';
import { MessageTranslationService } from '../message-translation/MessageTranslationService';
import { MessageReadStatusService } from '../MessageReadStatusService';
import { NotificationService } from '../notifications/NotificationService';
import { MessageValidator } from './MessageValidator';
import { MessageProcessor } from './MessageProcessor';
import { postSaveToolFields, queueMessageTranslation, runMessagePostSaveEffects } from './messagePostSaveEffects';
import { EngagementService } from '../engagement/EngagementService';
import { stickerFromMetadata } from '../stickers/messageSticker';
import {
  admitMessageForward,
  describeForwardRefusal,
  forwardedCopyRequest,
  isForwardRefused,
  sanitizeForwardReferences
} from './forwardAdmission';
import { admitAttachmentReply } from './attachmentReplySnapshot';
import { admitStoryReply } from './storyReplyAdmission';
import { advanceOwnClock } from '../conversations/ownClock';
import { admitBringSend, bringSendDepsOf, type AdmittedBringLink } from '../bring/bringSendLink';
import {
  admitConversationWrite,
  isConversationWriteRefused,
  describeConversationWriteRefusal,
  writeRefusalCode
} from './conversationWriteAdmission';
import { releasingBoth, sharedSendReservations, type SendReservationStore } from './newcomerSendReservations';
import { resolveParticipantRights, NEW_MEMBER_PERMISSIONS } from '../participantRights';
import { servedMessageSender } from '@meeshy/shared/utils/participant-helpers';
import { ANONYMOUS_SENDER_NAME_SELECT } from './anonymousSenderNameSelect';
import {
  attachmentSendRefusal,
  carriesAttachments, closesSomeMedia,
  loadCarriedAttachmentMimeTypes,
  loadGuestAttachmentKinds,
  proveCatalogSticker
} from './attachmentKindAdmission';
import { enhancedLogger, performanceLogger } from '../../utils/logger-enhanced';
import { getCachedParticipant, cacheParticipant } from '../../utils/participant-lookup-cache';
import { PARTICIPATION_VIVANTE } from '../../routes/conversations/utils/access-control';
import { normalizeLanguageCode } from '@meeshy/shared/utils/language-normalize';
import { RECIPIENT_LANG_SELECT, recipientLanguage } from '../../utils/recipient-language';
import { announceConversationLanguageChange } from '../message-translation/conversationLanguageChanges';
import { withOrphanedSenderRepair } from './withOrphanedSenderRepair';
import { ownReplayWhere, isClientMessageIdTakenError } from './clientMessageIdOwnership';
import { announceSenderBacklogRead, type ReadBroadcastDepsProvider } from './senderBacklogRead';
import { startedGroupAnnouncer, type StartedGroupAnnouncer } from '../conversations/announceStartedGroup';
import { isE2eePlaintextRefusal } from './e2eePlaintextAdmission';
import { isServerAtRestCiphertextRefusal, isServerAtRestUnavailable } from './serverAtRest';
import { isE2eeRelayRefusal } from '../e2ee/e2ee-relay-errors';
import { persistableEncryption } from './e2eeRelayPayload';
import { bodyOnlyFromSource, bringsOwnPieces } from './forwardBody';
import { admitSendSticker, productionStickerRefAdmissionDeps, recordMessageStickerCitation } from './messageStickerRefSend';
import { planSalonReturn } from '../conversations/communityMembershipSync';
import { confirmSalonEntry } from '../conversations/salonEntryConfirmation';
import { legacyMemberRole } from './legacyMemberRole';
import { newMemberRefusal } from '../conversations/newMemberAdmission';
import { cutClearTalkieOnEndToEndReturn, pairsSealedBeforeReturn } from '../conversations/endToEndReturnTalkieCut';
import { settleReplayedRow } from './writtenRegimeSettlement';
import { isRetryableMessageWrite, MESSAGE_SEND_RETRY_AFTER_SECONDS } from './retryableWrite';

const logger = enhancedLogger.child({ module: 'MessagingService' });

export class MessagingService {
  private validator: MessageValidator;
  private processor: MessageProcessor;
  private readStatusService: MessageReadStatusService;
  private engagementService: EngagementService;
  /** #14644 — l'annonce d'un groupe démarré par son premier message. */
  private readonly startedGroups: StartedGroupAnnouncer;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly translationService: MessageTranslationService,
    notificationService?: NotificationService,
    private readonly readBroadcastDeps?: ReadBroadcastDepsProvider,
    private readonly sendReservations: SendReservationStore = sharedSendReservations
  ) {
    this.validator = new MessageValidator(prisma);
    this.processor = new MessageProcessor(prisma, notificationService, translationService);
    this.readStatusService = new MessageReadStatusService(prisma);
    this.engagementService = new EngagementService(prisma);
    this.startedGroups = startedGroupAnnouncer(() => ({
      prisma,
      io: readBroadcastDeps?.().io,
      notificationService,
    }));
  }

  /**
   * Point d'entrée principal pour l'envoi de messages
   * Utilisé par REST et WebSocket endpoints
   *
   * @param participantId - The Participant.id of the sender (resolved by auth middleware)
   */
  async handleMessage(
    request: MessageRequest,
    participantId: string
  ): Promise<MessageResponse> {
    const startTime = Date.now();
    const requestId = this.generateRequestId();

    const corr: Record<string, any> = {
      clientMessageId: request.clientMessageId,
      conversationId: request.conversationId,
      participantId,
      requestId
    };

    logger.info('perf:messaging.handleMessage', {
      ...corr, step: 'messaging.handleMessage', phase: 'start'
    });

    // La fenêtre du mode lent que l'admission a RÉSERVÉE (règle 4). Tant que
    // la ligne n'est pas écrite, toute sortie — refus plus bas, panne de
    // `saveMessage` — la rend : un envoi que personne n'a reçu ne coûte pas
    // 30 s d'attente. Écrite (ou dédupliquée sur l'original), elle expire.
    let releaseReservation: (() => Promise<void>) | undefined;
    let persisted = false;

    try {
      // 0. Assainissement des références de transfert — AVANT la validation,
      //    pour qu'un `forwardedFromId` illisible ne compte pas comme contenu :
      //    dégradé ici, un forward-only malformé tombe en CONTENT_EMPTY
      //    explicite au lieu d'une « Erreur interne » à l'écriture Prisma.
      request = sanitizeForwardReferences(request);

      // 1. Validation de la requête
      const validationResult = await performanceLogger.withTiming(
        'messaging.validateRequest',
        () => this.validator.validateRequest(request),
        corr
      );
      if (!validationResult.isValid) {
        return this.createErrorResponse(validationResult.errors[0].message);
      }

      // 2. Résolution de l'ID de conversation
      const conversationId = await performanceLogger.withTiming(
        'messaging.resolveConversationId',
        () => this.validator.resolveConversationId(request.conversationId),
        corr
      );
      if (!conversationId) {
        return this.createErrorResponse('Conversation non trouvée');
      }

      // 3. Vérification des permissions via Participant
      let participant = await performanceLogger.withTiming(
        'messaging.participantLookup',
        async () => {
          const cached = getCachedParticipant(participantId, conversationId);
          if (cached) return cached;

          // `permissions` + `anonymousSession.rights` : nécessaires à
          // `resolveParticipantRights` (#4855) pour trancher `canSendMessages`
          // sans lecture Prisma supplémentaire — même projection que
          // `HISTORY_FLOOR_PARTICIPANT_SELECT` (`services/historyFloor.ts`).
          let p = await this.prisma.participant.findUnique({
            where: { id: participantId },
            select: {
              id: true, conversationId: true, isActive: true, bannedAt: true,
              permissions: true, anonymousSession: { select: { rights: true, shareLinkId: true } }
            }
          });
          if (!p || p.conversationId !== conversationId) {
            logger.error('DEPRECATED: userId passed as participantId — caller must pass Participant.id', { participantId, conversationId });
            p = await this.prisma.participant.findFirst({
              where: { userId: participantId, conversationId, ...PARTICIPATION_VIVANTE },
              select: {
                id: true, conversationId: true, isActive: true, bannedAt: true,
                permissions: true, anonymousSession: { select: { rights: true, shareLinkId: true } }
              }
            });
          }
          if (!p) {
            p = await this.ensureParticipantFromMember(participantId, conversationId);
          }
          if (p) {
            cacheParticipant(participantId, conversationId, p);
          }
          return p;
        },
        { ...corr, conversationId }
      );

      // #10440 — la participation VIVANTE (`PARTICIPATION_VIVANTE`) : active
      // ET non bannie. Une ligne active et bannie — la forme que
      // `restore-for-me` produisait avant #10436 — n'écrit pas, même si une
      // autre écriture la rallumait un jour sans lire `bannedAt`.
      if (!participant || !participant.isActive || participant.bannedAt) {
        return this.createErrorResponse(
          'Permissions insuffisantes pour envoyer des messages'
        );
      }

      // 3.5. Early dedup — runs after participant verification (security gate
      //      stays intact) but before language detection, link processing, and
      //      encryption context. Handles sequential retries with one DB read.
      //      Concurrent retries still resolve via the P2002 catch in saveMessage.
      if (request.clientMessageId) {
        const earlyHit = await performanceLogger.withTiming(
          'messaging.earlyDedupCheck',
          () => withOrphanedSenderRepair({ prisma: this.prisma, conversationIds: [conversationId] }, () => this.prisma.message.findFirst({
            // #19960 — le TRIO, jamais le couple : la clé appartient à son
            // AUTEUR. L'index partiel garde `(conversationId,
            // clientMessageId)`, donc un espace de noms PARTAGÉ ; apparier
            // dessus rendait la ligne d'un AUTRE participant en `success:
            // true` et jetait le message de l'appelant en silence. Loi :
            // `clientMessageIdOwnership.ts`.
            where: ownReplayWhere({ conversationId, clientMessageId: request.clientMessageId, senderId: participant.id }),
            // Fetch the sender relation so `createSuccessResponse` resolves
            // `senderId` to the User.id (clients compare it to their own
            // userId). Without it a sequential retry would return the raw
            // Participant.id — the concurrent P2002 dedup path in
            // MessageProcessor.saveMessage already carries this same shape.
            include: {
              sender: {
                select: {
                  id: true, displayName: true, avatar: true, type: true,
                  nickname: true, userId: true,
                  ...ANONYMOUS_SENDER_NAME_SELECT,
                  user: {
                    select: {
                      id: true, username: true, displayName: true,
                      firstName: true, lastName: true, avatar: true
                    }
                  }
                }
              }
            }
          })),
          corr
        );
        if (earlyHit) {
          const settled = await settleReplayedRow(this.prisma, earlyHit); // #26064 — avant d'acquitter, avant de retraduire
          // #11381 — la ligne relue est servie (et retraduite) en CLAIR, comme les deux autres chemins de dédup.
          const openedHit = await this.processor.revealStored(earlyHit);
          // Flag the in-process dedup marker so the caller (MessageHandler)
          // suppresses the `message:new` re-broadcast / agent-notify / stats
          // side effects. Without it, a sequential retry on the same
          // clientMessageId re-broadcasts the bubble to every recipient. This
          // mirrors the P2002 concurrent-retry path in MessageProcessor.saveMessage.
          (openedHit as { isDuplicate?: boolean }).isDuplicate = true;
          if (settled === 'stands' && this.isTranslationsEmpty((openedHit as { translations?: unknown }).translations)) {
            void this.queueTranslation(openedHit, openedHit.originalLanguage ?? 'fr').catch((err) =>
              logger.error('background re-translation failed on early dedup', err as Error)
            );
          }
          logger.info('perf:messaging.handleMessage', {
            ...corr, step: 'messaging.handleMessage', phase: 'end',
            durationMs: Date.now() - startTime, messageId: openedHit.id, earlyDedupHit: true
          });
          return this.createSuccessResponse(openedHit);
        }
      }

      // 3.6. Admission par l'ÉTAT DU CONTENEUR — la clôture, puis le rang
      //      d'écriture, puis le mode lent. Aucune des gardes traversées jusqu'ici ne lit l'état de
      //      la conversation : celle du dessus porte bien un `isActive`, mais
      //      c'est celui du `Participant`, et fermer une conversation ne touche
      //      aucune ligne `Participant`. Le drapeau `isAnnouncementChannel` ne
      //      gouvernait rien non plus — sa règle vivait dans
      //      `MessageValidator.checkPermissions`, sans un seul appelant de
      //      production. `slowModeSeconds` était le troisième du même genre :
      //      réglable depuis l'écran de réglages iOS, diffusé aux clients, et
      //      appliqué par personne. Voir `conversationWriteAdmission`.
      //
      //      Posé ICI, comme `admitMessageForward` plus bas, parce que les
      //      trois transports d'envoi convergent sur `handleMessage`.
      //
      //      APRÈS le dedup précoce, et c'est la seule position juste : sur un
      //      rejeu la ligne existe déjà — le message avait été accepté quand la
      //      conversation était ouverte. Le refuser maintenant ferait marquer
      //      « échoué » un message pourtant délivré à tous ses destinataires.
      //
      //      AVANT la détection de langue : quand le client omet
      //      `originalLanguage`, l'étape suivante paie un aller-retour HTTP
      //      vers le translator. Un envoi qui va être refusé ne doit pas
      //      l'acheter.
      const conversationAdmission = await performanceLogger.withTiming(
        'messaging.conversationWriteAdmission',
        () => admitConversationWrite(this.prisma, {
          conversationId,
          senderParticipantId: participant.id,
          reservations: this.sendReservations,
          sendId: request.clientMessageId
        }),
        { ...corr, conversationId }
      );
      if (isConversationWriteRefused(conversationAdmission)) {
        logger.info('conversation write refused', {
          ...corr, conversationId, reason: conversationAdmission.reason,
          retryAfterSeconds: conversationAdmission.retryAfterSeconds
        });
        return this.createErrorResponse(
          describeConversationWriteRefusal(conversationAdmission),
          writeRefusalCode(conversationAdmission),
          conversationAdmission.reason === 'newcomer-slow-mode' ? conversationAdmission.retryAfterSeconds : undefined
        );
      }
      releaseReservation = conversationAdmission.releaseReservation;

      // 3.7. Droit D'ÉCRITURE DU PARTICIPANT (#4855) — distinct de l'état du
      //      conteneur ci-dessus : `canSendMessages` est un droit PERSONNEL
      //      (instantané figé au join, retirable par un hôte via
      //      `PATCH …/participants/:id/rights`), jamais une règle de la
      //      conversation elle-même. Seul `routes/links/messages.ts`
      //      l'appliquait jusqu'ici — ni cette route REST canonique ni
      //      `message:send` (les deux convergent ici) ne le lisaient : un hôte
      //      qui retirait le droit d'écrire à un invité voyait
      //      `participant:rights-updated` fermer le composeur du client
      //      obéissant, pendant qu'un client qui postait quand même (ou sans
      //      cet écouteur) passait.
      //
      //      Même loi que `historyFloorFor` / `participantConversationPayload`
      //      — `resolveParticipantRights` (`services/participantRights.ts`),
      //      jamais `participant.permissions` brut : l'instantané ne voit pas
      //      la surcharge que l'hôte a posée depuis. `=== false` explicite :
      //      un droit ABSENT (participant auto-créé, ligne héritée sans
      //      `permissions` sélectionné) est permissif, comme partout ailleurs
      //      dans ce module — seul un refus EXPLICITE bloque.
      const senderRights = participant.permissions
        ? resolveParticipantRights({ permissions: participant.permissions, anonymousSession: participant.anonymousSession })
        : null;
      if (senderRights?.canSendMessages === false) {
        logger.info('participant write right denied', { ...corr, conversationId });
        return this.createErrorResponse(
          'Vous n\'êtes pas autorisé à envoyer des messages',
          'WRITE_NOT_PERMITTED'
        );
      }

      // 3.8. Droits DE PIÈCE JOINTE (#5151) — distincts de `canSendMessages`
      //      ci-dessus : ce qu'on a le droit de JOINDRE, pas d'ÉCRIRE. Un hôte
      //      peut laisser un invité écrire (`canSendMessages: true`) sans le
      //      laisser illustrer (`canSendImages: false`) — `upload.ts` ne garde
      //      que le TÉLÉVERSEMENT du fichier, jamais son admission au moment
      //      où il est RATTACHÉ à un message envoyé par ce transport. Le droit
      //      dépend du TYPE de chaque pièce (`attachmentSendRightForMimeType`,
      //      même table que `senderRights` ci-dessus) — d'où la lecture
      //      supplémentaire, minimale (id + mimeType uniquement).
      //
      //      #10001 — un INVITÉ dont le lien liste ses familles (World Wide)
      //      relève d'un autre régime : la famille de chaque pièce, jamais
      //      l'instantané du join (`attachmentKindAdmission.ts`).
      //
      //      #10051 — un TRANSFERT ou une DIFFUSION recopie les pièces de sa
      //      source avec l'invité pour auteur : pour un invité, elles passent
      //      la même garde que les pièces rattachées. Un compte n'est pas
      //      concerné (la règle de #5151 ne visait que le rattachement).
      const guestShareLinkId = participant.anonymousSession?.shareLinkId;
      const carried = guestShareLinkId || closesSomeMedia(senderRights)
        ? request
        : { attachmentIds: request.attachmentIds };
      if ((senderRights || guestShareLinkId) && carriesAttachments(carried)) {
        const mimeTypes = await loadCarriedAttachmentMimeTypes(this.prisma, carried);
        const guestKinds = guestShareLinkId
          ? await loadGuestAttachmentKinds(this.prisma, { shareLinkId: guestShareLinkId, conversationId })
          : null;
        // #23026 — un sticker du catalogue PROUVÉ par son empreinte relève du droit d'écrire.
        const provenCatalogSticker = !guestShareLinkId && senderRights?.canSendImages === false
          && await proveCatalogSticker(this.prisma, { carried: request, sticker: request.sticker });
        const refusal = attachmentSendRefusal({
          mimeTypes,
          guestKinds,
          senderRights,
          hostOverride: participant.anonymousSession?.rights, provenCatalogSticker
        });
        if (refusal) {
          logger.info('participant attachment refused', { ...corr, conversationId, code: refusal.code });
          return this.createErrorResponse(refusal.message, refusal.code);
        }
      }

      // 3.9. Un message `sticker` porte UNE référence prouvée (#23142) — les trois transports convergent ici.
      const stickerSend = await admitSendSticker(this.prisma, () => productionStickerRefAdmissionDeps(this.prisma), {
        request, conversationId, participantId: participant.id
      });
      if (stickerSend.kind === 'refused') {
        logger.info('sticker reference refused', { ...corr, conversationId, code: stickerSend.code });
        return this.createErrorResponse(stickerSend.message, stickerSend.code);
      }
      request = stickerSend.request;

      // 4. Détection de langue — trust the client's `originalLanguage` when
      //    provided. iOS detects it locally (ConversationViewModel:
      //    detectKeyboardLanguage()) and the web via navigator.language ;
      //    calling the translator just to validate the claim costs a full
      //    HTTP round-trip per message (~266 ms cold, ~11 ms warm) for zero
      //    practical gain — the validation never reverted a legit client
      //    claim in observed prod traffic. The detector is now ONLY invoked
      //    when the client omits `originalLanguage` entirely (anon flows,
      //    legacy clients).
      //
      //    The socket schema is `originalLanguage: z.string().optional()`, so an
      //    EMPTY / whitespace-only string is a valid payload (common when
      //    client-side detection fails). A nullish (`??`) guard would let `''`
      //    through and persist `Message.originalLanguage = ''`, which downstream
      //    broadcasts as `'fr'` (Prisme corruption). Trim-then-truthy is what
      //    forces those blank claims back onto the detector.
      //
      //    Canonicalise the trusted claim at this WRITE boundary (SSOT
      //    `normalizeLanguageCode`): clients send the raw platform locale — iOS
      //    `Locale.current` ('fr_FR'), web `navigator.language` ('fr-FR'), or a
      //    bare 'FR'. Persisting that verbatim fragments every downstream
      //    consumer keyed on `Message.originalLanguage` (NLLB source, translation
      //    cache key, per-language stats, admin analytics) and forced each of
      //    them to re-normalise defensively on read. Normalising once here makes
      //    the DB the single source of truth. Codes the SSOT cannot reduce
      //    (irreducible ISO 639-3 like 'bas', unknown 2-letter) are kept verbatim
      //    via the fallback — the claim is still trusted, never dropped.
      const claimedLanguage = request.originalLanguage?.trim();
      const originalLanguage = claimedLanguage
        ? (normalizeLanguageCode(claimedLanguage) ?? claimedLanguage)
        : (request.content
            ? await performanceLogger.withTiming(
                'messaging.detectLanguage',
                () => this.validator.detectLanguage(request.content!),
                corr
              )
            : 'fr');

      // 4.4. Admission de la CITATION (#6601) et de sa PIÈCE NOMMÉE (#9909)
      //      — `replyToId` doit désigner un message VIVANT de CETTE
      //      conversation, et une pièce citée en plus doit appartenir à ce
      //      message. Posé ICI parce que les trois transports d'envoi (REST,
      //      socket texte, socket pièces jointes) convergent sur
      //      `handleMessage`, seul site qui voit `conversationId` déjà résolu
      //      sans jamais faire confiance au client.
      //
      //      La requête est ensuite RÉÉCRITE avec l'instantané ADMIS : ce que
      //      le transport a reçu (nature déclarée comprise) n'atteint jamais
      //      `metadata.attachmentReplyTo`, seule la nature relue du MIME y
      //      entre. La route REST relit la même garde plus tôt pour répondre
      //      en 400 ; la seconde lecture est redondante mais inoffensive.
      const citation = await admitAttachmentReply(this.prisma, {
        conversationId,
        senderParticipantId: participant.id,
        replyToId: request.replyToId,
        attachmentReplyTo: request.attachmentReplyTo
      });
      if (!citation.ok) {
        logger.info('reply citation refused', { ...corr, conversationId, reason: citation.reason });
        return this.createErrorResponse(citation.reason ?? 'Message cité invalide');
      }
      request = { ...request, attachmentReplyTo: citation.snapshot ?? undefined };

      // 4.4 bis. Admission de la STORY citée (#7882) — la jumelle de #6601 sur
      //      le second champ de citation. `storyReplyToId` gèle l'instantané du
      //      post dans `metadata.postReplyTo` puis le diffuse aux membres :
      //      l'expéditeur doit pouvoir VOIR la story, et son auteur être
      //      membre ACTIF de CETTE conversation.
      //      Même site, même raison : les trois transports convergent ici.
      const storyCitation = await admitStoryReply(this.prisma, {
        conversationId,
        senderParticipantId: participant.id,
        storyReplyToId: request.storyReplyToId
      });
      if (!storyCitation.ok) {
        logger.info('story reply citation refused', { ...corr, conversationId, reason: storyCitation.reason });
        return this.createErrorResponse(storyCitation.reason ?? 'Story citée invalide');
      }

      // 4.5. Admission du TRANSFERT — la dernière sortie de l'éphémère et de la
      //      vue unique. Une copie transférée est une ligne `Message`
      //      indépendante : sans ce garde elle naît sans échéance et sans
      //      budget, et survit à la destruction de l'original. Posé ICI parce
      //      que les trois transports d'envoi (REST, socket texte, socket
      //      pièces jointes) convergent sur `handleMessage` — un garde par
      //      route aurait été la quatrième copie d'une règle de permission.
      //
      //      Après le dedup précoce : sur un rejeu la ligne existe déjà, et
      //      relire la source ne servirait qu'à payer une lecture de plus.
      //
      //      `bodyOnlyFromSource` est le MIROIR de l'exemption de
      //      `MessageValidator.validateRequest` : ce que le validateur laisse
      //      passer sur la seule foi de `forwardedFromId`, ce garde le fait
      //      tenir. Sans lui, un transfert dont la source a disparu créait une
      //      ligne sans contenu, sans pièce jointe et sans chiffré — une bulle
      //      vide diffusée à tous. Les deux règles évoluent ensemble.
      //
      //      #9579 — l'expéditeur est remis au garde : un transfert n'est admis
      //      que s'il peut LIRE la source, et la conversation de provenance
      //      n'est gardée que si la source y vit.
      const forwardAdmission = await admitMessageForward(this.prisma, {
        forwardedFromId: request.forwardedFromId,
        senderParticipantId: participant.id,
        forwardedFromConversationId: request.forwardedFromConversationId,
        at: new Date(),
        bodyOnlyFromSource: bodyOnlyFromSource(request),
        forwardedAttachmentIds: request.forwardedAttachmentIds,
        bringsOwnPieces: bringsOwnPieces(request)
      });
      // #9598 — le motif voyage en `code`, stable ; la phrase reste pour les
      // anciens clients.
      if (isForwardRefused(forwardAdmission)) {
        logger.info('forward refused', { ...corr, reason: forwardAdmission.reason });
        return this.createErrorResponse(describeForwardRefusal(forwardAdmission), forwardAdmission.reason);
      }

      // 4.6. #26050 — le Bring que ce message porte ; sans concordance, il part sans indicateur.
      const bring = await admitBringSend(bringSendDepsOf(this.prisma), { request, conversationId, participantId: participant.id });
      if (bring.kind === 'blocked') return this.createErrorResponse(ErrorMessages[ErrorCode.USER_BLOCKED].en, ErrorCode.USER_BLOCKED);
      releaseReservation = releasingBoth(bring.release, releaseReservation);

      // 5. Sauvegarde du message en base. Phase 4 §6.2 — `clientMessageId`
      //    est propagé pour permettre le pattern catch-P2002 atomique au
      //    niveau Prisma (cf MessageProcessor.saveMessage). Si l'INSERT
      //    déclenche un duplicate-key, MessageProcessor relit l'existant
      //    et flague `(message as any).isDuplicate = true`.
      //
      //    `forwardedCopyRequest` (#9572) pose le VERDICT du garde ci-dessus,
      //    APRÈS le spread de la requête : ce qu'un client aurait glissé sous
      //    `forwardImposes` est écrasé. `saveMessage` en tire durée bornée,
      //    bits et flou de la copie ; une source indisponible retire
      //    `forwardedFromId`, donc rien de la source n'est recopié.
      const message = await performanceLogger.withTiming(
        'messaging.saveMessage',
        () => this.processor.saveMessage({
          ...request,
          ...forwardedCopyRequest(request, forwardAdmission),
          originalLanguage,
          conversationId,
          senderId: participant!.id,
          mentionedUserIds: request.mentionedUserIds,
          // GW-12 (#18906) — la métadonnée gardée est une liste blanche ; le reste
          // est retenu, et le journal n'en nomme que les clés.
          ...persistableEncryption(request.encryptedPayload, {
            onWithheld: ({ count, named }) => logger.warn('e2ee metadata keys withheld from the message row', { ...corr, conversationId, withheldCount: count, withheldNamed: named })
          }),
          deviceLayerRelay: request.deviceLayer,
          clientMessageId: request.clientMessageId, bringLink: bring.link
        }),
        { ...corr, conversationId }
      );
      persisted = true;
      await recordMessageStickerCitation(this.prisma, stickerSend.citation, message);

      const isDuplicate =
        Boolean((message as { isDuplicate?: boolean }).isDuplicate);

      // The client ACK must be returned the instant the message is persisted —
      // it is what flips the sender's bubble from the pending clock to the
      // single checkmark. Every post-save side effect (conversation bump,
      // sender read-cursor, translation queue, stats) is therefore moved OFF
      // the ACK path and runs in the background. Both the Socket.IO and the
      // REST entry points funnel through `handleMessage`, so both inherit the
      // fast ACK.

      if (isDuplicate) {
        // Dedup hit: the first attempt already ran the side effects (mark as
        // read, conversation bump, stats). Re-translate ONLY when the stored
        // record has no translations — the translator was likely down on the
        // first attempt — and do it off the ACK path.
        const translations = (message as { translations?: unknown }).translations;
        if (this.isTranslationsEmpty(translations)) {
          void this.queueTranslation(message, message.originalLanguage).catch((err) =>
            logger.error('background re-translation failed', err as Error)
          );
        }
        const response = this.createSuccessResponse(message);
        logger.info('perf:messaging.handleMessage', {
          ...corr, step: 'messaging.handleMessage', phase: 'end',
          durationMs: Date.now() - startTime,
          messageId: message.id, dedupHit: true
        });
        return response;
      }

      // 5 bis. #14643 — admis quand la conversation était ouverte, écrit
      //        pendant son obsolescence : le message naît effacé et ne part
      //        nulle part. `saveMessage` l'a relu avec le régime (#26064).
      if (message.conversationObsoleted) {
        logger.info('message sealed: conversation obsoleted while writing', { ...corr, conversationId, messageId: message.id });
        return this.createErrorResponse(
          describeConversationWriteRefusal({ admitted: false, reason: 'conversation-closed' })
        );
      }

      // 6. Réponse unifiée — générée immédiatement après la persistance.
      const response = this.createSuccessResponse(message);

      // 7. Effets de bord post-save — exécutés en arrière-plan, JAMAIS sur le
      //    chemin de l'ACK (cf. note ci-dessus).
      // La langue PERSISTÉE, jamais la déclarée : en e2ee la ligne porte une
      // constante, et les statistiques de langue ne doivent rien apprendre de
      // plus (GW-12, #18906).
      this.runPostSaveSideEffects({
        message,
        conversationId,
        senderParticipantId: participant!.id,
        originalLanguage: message.originalLanguage, bringLink: bring.link
      });

      logger.info('perf:messaging.handleMessage', {
        ...corr, step: 'messaging.handleMessage', phase: 'end',
        durationMs: Date.now() - startTime, messageId: message.id
      });

      return response;

    } catch (error) {
      // #11216 — un clair refusé en e2ee n'est pas une panne : son motif voyage en `code`.
      if (isE2eePlaintextRefusal(error)) {
        logger.info('e2ee plaintext refused', { ...corr });
        return this.createErrorResponse(error.message, error.code);
      }
      // #11381 — sans clé maîtresse, un message server/hybrid est refusé, jamais écrit en clair.
      if (isServerAtRestUnavailable(error)) {
        logger.warn('server at-rest encryption unavailable', { ...corr, reason: error.reason });
        return this.createErrorResponse(error.message, error.code);
      }
      if (isServerAtRestCiphertextRefusal(error)) {
        logger.warn('client at-rest ciphertext refused', { ...corr });
        return this.createErrorResponse(error.message, error.code);
      }
      // #19960 — la clé d'idempotence est tenue par un AUTRE expéditeur :
      // l'index partiel interdit la seconde ligne, et renvoyer sous la MÊME
      // clé échouerait toujours. Le motif voyage nommé, jamais en 500 muet.
      if (isClientMessageIdTakenError(error)) {
        logger.warn('clientMessageId already held by another sender', { ...corr, conversationId: error.conversationId });
        return this.createErrorResponse(error.message, error.code);
      }
      // Audit de #19080, E3 — une transaction non validée (P2034, P2028) n'est pas un refus : rejouable.
      // #19786 — une clé de conversation qu'on n'a pas pu créer non plus : rien n'est écrit.
      if (isRetryableMessageWrite(error)) {
        logger.warn('message write not committed, retryable', { ...corr, prismaCode: (error as { code?: string }).code });
        return this.createErrorResponse(
          ErrorMessages[ErrorCode.MESSAGE_SEND_RETRYABLE].fr, ErrorCode.MESSAGE_SEND_RETRYABLE, MESSAGE_SEND_RETRY_AFTER_SECONDS
        );
      }
      // #3706 — un envoi libsignal refusé (Sesame, appareil, ancien client) : son code et son écart voyagent.
      if (isE2eeRelayRefusal(error)) {
        logger.info('e2ee relay refused', { ...corr, code: error.code });
        return { ...this.createErrorResponse(error.message, error.code), ...(error.mismatch ? { e2eeMismatch: error.mismatch } : {}) };
      }
      logger.warn('perf:messaging.handleMessage', {
        ...corr, step: 'messaging.handleMessage', phase: 'end',
        durationMs: Date.now() - startTime, errored: true,
        errorMessage: error instanceof Error ? error.message : String(error)
      });
      logger.error('Error handling message', error as Error);
      return this.createErrorResponse(
        'Erreur interne lors de l\'envoi du message'
      );
    } finally {
      if (releaseReservation && !persisted) {
        await releaseReservation().catch((error: unknown) =>
          logger.warn('newcomer slow-mode reservation release failed', {
            ...corr, errorMessage: error instanceof Error ? error.message : String(error)
          })
        );
      }
    }
  }

  /**
   * Effets de bord post-save qui ne doivent JAMAIS retarder l'ACK client.
   *
   * Les trois que TOUT message committé doit à sa conversation — bump du
   * timestamp, mise en file de la traduction, statistiques de langue — vivent
   * dans `runMessagePostSaveEffects`, hors de cette classe : les routes de lien
   * de partage la contournent entièrement, et une obligation produit enfermée
   * dans un `private` n'est honorable que par les appelants de sa classe.
   *
   * Le quatrième reste ICI : l'avancement du curseur de lecture de l'auteur
   * demande un vrai `Participant`, ce que seul ce chemin garantit (la route de
   * lien authentifiée peut porter `{ id: userId }` synthétique pour la
   * conversation globale). Cf. le docstring de l'unité partagée.
   *
   * Chaque effet s'exécute indépendamment avec sa propre capture d'erreur — une
   * défaillance n'empêche pas les autres, et aucune ne bloque la réponse qui
   * fait passer la coche de l'expéditeur.
   */
  private runPostSaveSideEffects(args: {
    message: Message;
    conversationId: string;
    senderParticipantId: string;
    originalLanguage: string;
    bringLink?: AdmittedBringLink;
  }): void {
    const { message, conversationId, senderParticipantId, originalLanguage, bringLink } = args;

    // `sender` et `attachments` viennent de l'`include` de `saveMessage` — les
    // seconds RAFRAÎCHIS après `handleAttachments` (ÉTAPE 4 bis), sans quoi le
    // comptage verrait la liste vide capturée par `message.create`.
    const saved = message as typeof message & {
      sender?: { userId?: string | null } | null;
      attachments?: Array<{ mimeType?: string | null }> | null;
      replyTo?: { sender?: { userId?: string | null } | null } | null;
    };

    // #26050 — masquée à l'autre, la ligne n'avance que l'horloge de son auteur (`ownClock.ts`).
    if (bringLink?.hiddenFrom) return void advanceOwnClock(this.prisma, { userId: bringLink.fromUserId, conversationId, lineAt: message.createdAt });
    runMessagePostSaveEffects({
      prisma: this.prisma,
      translationService: this.translationService,
      engagementService: bringLink?.direction === 'sent' ? null : this.engagementService,
      startedGroupAnnouncer: this.startedGroups,
      message: {
        id: message.id,
        conversationId: message.conversationId,
        senderId: message.senderId,
        senderUserId: saved.sender?.userId ?? null,
        attachmentMimeTypes: (saved.attachments ?? []).map((att) => att.mimeType ?? ''),
        hasSticker: Boolean(stickerFromMetadata(message.metadata)),
        ...postSaveToolFields(saved),
        content: message.content,
        messageType: message.messageType,
        replyToId: message.replyToId,
        storyReplyToId: message.storyReplyToId ?? null,
        encryptionMode: message.encryptionMode ?? null
      },
      originalLanguage,
      onError: (effect, err) =>
        logger.error(`post-save ${effect} failed`, err as Error)
    });

    // G-8 (#7347) — l'arriéré que la réponse marque lu se DIT à la
    // conversation, message par message (`announceSenderBacklogRead`).
    const frozenSince = new Date();
    void this.readStatusService
      .markMessagesAsRead(senderParticipantId, conversationId, message.id)
      .then((frozenCount) =>
        announceSenderBacklogRead({
          depsProvider: this.readBroadcastDeps,
          frozenCount,
          frozenSince,
          participantId: senderParticipantId,
          conversationId,
          senderUserId: saved.sender?.userId ?? null,
        })
      )
      .catch((err) =>
        logger.error('post-save markMessagesAsRead failed', err as Error)
      );
  }

  /**
   * Phase 4 §6.2.1 — `MessageTranslation` est un Json field embedded dans
   * `Message.translations` (cf prisma/schema.prisma). Le check de
   * "traductions absentes" est donc sur la taille du Json, pas sur un
   * `.length` de relation Prisma. Une dedup hit avec ce Json vide signifie
   * que le translator était down lors du premier insert : on re-pousse.
   */
  private isTranslationsEmpty(translations: unknown): boolean {
    if (!translations) return true;
    if (typeof translations !== 'object') return true;
    return Object.keys(translations as Record<string, unknown>).length === 0;
  }

  /**
   * Queue le message pour traduction asynchrone.
   * Phase 4 — `options.skip` permet aux dedup hits avec traductions déjà
   * présentes d'éviter le re-push ZMQ (les traductions existantes restent
   * la source de vérité).
   */
  private async queueTranslation(
    message: Message,
    originalLanguage: string,
    options: { skip?: boolean } = {}
  ): Promise<any> {
    if (options.skip) {
      return {
        status: 'skipped',
        languagesRequested: [],
        languagesCompleted: [],
        languagesFailed: []
      };
    }
    try {
      await queueMessageTranslation({
        translationService: this.translationService,
        message,
        originalLanguage
      });

      return {
        status: 'pending',
        languagesRequested: [],
        languagesCompleted: [],
        languagesFailed: [],
        estimatedCompletionTime: 1000
      };

    } catch (error) {
      logger.error('Error queuing translation', error as Error);
      return {
        status: 'failed',
        languagesRequested: [],
        languagesCompleted: [],
        languagesFailed: ['unknown']
      };
    }
  }

  /**
   * Génère une réponse de succès
   *
   * L'ACK porte le message persisté, et rien d'autre. Il traînait un bloc
   * `metadata` que personne ne lisait : les TROIS appelants de `handleMessage`
   * (`MessageHandler.handleMessageSend`, `handleMessageSendWithAttachments`,
   * `MeeshySocketIOManager.handleAgentResponse`) n'utilisent que `success`,
   * `data` et `error` — `_sendResponse` remplace même la réponse entière par
   * `buildMessageAckData(data)` avant de rappeler le client.
   *
   * Ce que le bloc annonçait ne se mesurait pas : `deliveryStatus` était
   * `{recipientCount: 1, deliveredCount: 1, readCount: 1}` en dur — un envoi
   * dans un groupe de douze annonçait « livré à 1, lu par 1 » à l'instant de
   * la persistance — et les sous-temps `dbQueryTime` / `translationQueueTime` /
   * `validationTime` étaient des fractions arbitraires du temps total. Le
   * `context`, lui, coûtait DEUX balayages du contenu (`extractMentions` +
   * `containsLinks`) sur le chemin que cette méthode garde délibérément libre
   * de tout effet de bord.
   *
   * Le compte des accusés faisant autorité vit dans
   * `MessageReadStatusService.getConversationReadStatuses` et sort par les
   * routes de messages ; s'il doit un jour accompagner l'ACK, c'est de là
   * qu'il viendra.
   */
  private createSuccessResponse(message: Message): MessageResponse {
    // CORRECTION senderId: message.senderId = Participant.id (FK Prisma).
    // Les clients comparent senderId avec leur userId → on normalise avant sérialisation.
    const senderObj = (message as any).sender;
    const resolvedSenderId = senderObj?.userId ?? senderObj?.user?.id ?? message.senderId;

    return {
      success: true,
      data: {
        ...message,
        // #10120 — l'auteur tel que la liste le sert : un invité y porte son
        // nom donné, son pseudo en handle, jamais son profil de session.
        ...(senderObj ? { sender: servedMessageSender(senderObj) } : {}),
        senderId: resolvedSenderId,
        senderParticipantId: message.senderId,
        timestamp: message.createdAt
      } as any,
      message: 'Message envoyé avec succès'
    };
  }

  /**
   * Génère une réponse d'erreur
   */
  private createErrorResponse(error: string, code?: string, retryAfter?: number): MessageResponse {
    return {
      success: false,
      error,
      ...(code ? { code } : {}),
      ...(retryAfter !== undefined ? { retryAfter } : {}),
      data: null as any
    };
  }

  /**
   * Expose le service de statuts de lecture pour utilisation externe
   */
  public getReadStatusService(): MessageReadStatusService {
    return this.readStatusService;
  }

  /**
   * Utilitaires
   */
  private generateRequestId(): string {
    return `msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  /**
   * Auto-create a Participant from legacy ConversationMember data.
   * This bridges the gap between the old ConversationMember model and
   * the new unified Participant model during migration.
   */
  private async ensureParticipantFromMember(
    userId: string,
    conversationId: string
  ): Promise<{
    id: string;
    conversationId: string;
    isActive: boolean;
    bannedAt: Date | null;
    permissions: ParticipantPermissions;
    anonymousSession: { rights: AnonymousRightsOverride | null; shareLinkId: string } | null;
  } | null> {
    try {
      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, username: true, displayName: true, firstName: true, lastName: true, avatar: true, ...RECIPIENT_LANG_SELECT }
      });
      if (!user) return null;

      // #10443 — le pont ne sert qu'un utilisateur SANS ligne `Participant`
      // dans cette conversation. Le repli par userId qui l'appelle exige une
      // participation VIVANTE : un banni, ou un membre parti, y échoue, et un
      // `ConversationMember` hérité encore actif lui recréait une
      // participation active — seul l'index unique la refusait, s'il est posé.
      const existing = await this.prisma.participant.findFirst({
        where: { userId, conversationId },
        select: { id: true }
      });
      if (existing) return null;

      // #16724 — recréer une participation, c'est ENTRER dans le salon : un
      // salon d'une communauté privée (ou désactivée) n'accueille que son
      // créateur et ses membres actifs (#16695, #16704). Et c'est faire
      // entrer un NOUVEAU membre (#16188) : la loi d'entrée refuse un second
      // membre dans une conversation externe et un troisième dans un
      // tête-à-tête chiffré de bout en bout, dont Sesame ne connaît que la paire.
      const conversation = await this.prisma.conversation.findUnique({
        where: { id: conversationId },
        select: { communityId: true, type: true, encryptionMode: true }
      });
      if (!conversation) return null;
      if (newMemberRefusal(conversation)) return null;
      const salonReturn = await planSalonReturn(this.prisma, { communityId: conversation.communityId, userId });
      if (salonReturn.admission.kind !== 'admitted') return null;

      // Check legacy ConversationMember collection via raw query
      const members = await (this.prisma as any).$runCommandRaw({
        find: 'ConversationMember',
        filter: {
          userId: { $oid: userId },
          conversationId: { $oid: conversationId },
          isActive: true
        },
        limit: 1
      });

      const memberDoc = members?.cursor?.firstBatch?.[0];
      if (!memberDoc) return null;

      // #23572 — la paire se juge sur l'état d'AVANT l'écriture.
      const sealedBefore = await pairsSealedBeforeReturn(this.prisma, { conversationId, conversation, returningUserId: user.id });
      const participant = await this.prisma.participant.create({
        data: {
          conversationId,
          type: 'user',
          userId: user.id,
          displayName: user.displayName || `${user.firstName || ''} ${user.lastName || ''}`.trim() || user.username,
          avatar: user.avatar,
          role: legacyMemberRole(memberDoc.role),
          language: recipientLanguage(user, 'fr'),
          // #6080 — le repli d'un droit ABSENT du document hérité est la table
          // du site unique, jamais `false`. Ces `permissions` alimentent
          // `senderRights` dans la MÊME requête : les deux `?? false` sur vidéo
          // et audio ne projetaient pas une valeur, ils GOUVERNAIENT le refus de
          // #5151 — et la collection `ConversationMember` est antérieure à ces
          // deux droits, donc le cas nominal est l'absence. Ce que le document
          // hérité DIT reste souverain : `??` distingue « non dit » de `false`.
          permissions: {
            canSendMessages: memberDoc.canSendMessage ?? NEW_MEMBER_PERMISSIONS.canSendMessages,
            canSendFiles: memberDoc.canSendFiles ?? NEW_MEMBER_PERMISSIONS.canSendFiles,
            canSendImages: memberDoc.canSendImages ?? NEW_MEMBER_PERMISSIONS.canSendImages,
            canSendVideos: memberDoc.canSendVideos ?? NEW_MEMBER_PERMISSIONS.canSendVideos,
            canSendAudios: memberDoc.canSendAudios ?? NEW_MEMBER_PERMISSIONS.canSendAudios,
            canSendLocations: memberDoc.canSendLocations ?? NEW_MEMBER_PERMISSIONS.canSendLocations,
            canSendLinks: memberDoc.canSendLinks ?? NEW_MEMBER_PERMISSIONS.canSendLinks
          },
          isActive: true,
          joinedAt: memberDoc.joinedAt ? new Date(memberDoc.joinedAt) : new Date(),
          // Materialise deletedForMe = null explicitement. Sans cela, Prisma
          // n'ecrit PAS le champ dans MongoDB pour les fields optional non
          // initialises. Les filters de listing (`deletedForMe: null`) peuvent
          // ne pas matcher les docs ou le champ est absent — bug observe le
          // 2026-05-11 (10 Participants invisibles, conversations DM
          // disparues de la liste).
          deletedForMe: null
        },
        select: {
          id: true, conversationId: true, isActive: true, bannedAt: true,
          permissions: true, anonymousSession: { select: { rights: true, shareLinkId: true } }
        }
      });

      // #20890 — un retrait commis entre le verdict et cette écriture referme la ligne recréée.
      if (!(await confirmSalonEntry(this.prisma, { ...salonReturn, userId, participantId: participant.id, conversationId, now: new Date() }))) return null;
      // #23534 — entrer dans un tête-à-tête que le serveur ne lit pas (mode inconnu, que `newMemberRefusal` laisse passer) rend la paire chiffrée pour la porte du talkie : sa voix en clair s'arrête, comme aux quatre autres portes de rentrée (#23438).
      await cutClearTalkieOnEndToEndReturn(this.prisma, { conversationId, conversation, returningUserId: user.id, sealedBefore });
      announceConversationLanguageChange({ kind: 'arrival', conversationId, language: recipientLanguage(user, 'fr'), readerUserId: user.id });
      logger.info('Auto-created Participant', { conversationId });
      return participant;
    } catch (error) {
      logger.error('Error auto-creating participant', error as Error);
      return null;
    }
  }
}
