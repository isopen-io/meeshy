import { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { MessageTranslationService } from '../../services/message-translation/MessageTranslationService';
import { MessagingService } from '../../services/messaging/MessagingService';
import { createUnifiedAuthMiddleware } from '../../middleware/auth';

// Le fragment vit dans `utils/message-sender-select.ts` (partagé avec le delta
// `/sync`, qui ne peut pas importer ce module de routes) et reste ré-exporté ici
// pour les appelants historiques.
import { messageSenderUserSelect } from './utils/message-sender-select';
export { messageSenderUserSelect };

// #4284 — découpage par responsabilité : chaque route vit désormais dans un
// fichier frère (`messages-<surface>.ts`), et ce fichier ne fait plus que les
// enregistrer, DANS L'ORDRE ORIGINAL de déclaration (Fastify n'exige pas cet
// ordre pour des chemins distincts, mais `route-manifest.json` le reflète).
// `SendMessageBodySchema` et `buildAfterWatermarkClause` restent importables
// depuis CE fichier (tests + appelants historiques) via ré-export explicite.
// #4349 — `POST /conversations/:id/mark-read` est un ADAPTATEUR de la
// collection unique d'accusés : le gestionnaire, son dimensionnement de débit
// et toutes ses gardes viennent d'ICI, jamais d'une copie locale.
import { receiptContext, receiptHandlers } from './receipts';
import { registerMessagesListRoute } from './messages-list';
import { registerMarkReadRoute, registerMarkUnreadRoute } from './messages-read-status';
import { registerSendMessageRoute } from './messages-send';
import { registerMessagePinRoutes } from './messages-pin';
import { registerMessageViewOnceRoutes } from './messages-view-once';
import { registerMessageAfterReadRoutes } from './messages-after-read';
import { registerMessageCaptureRoutes } from './messages-capture';
import { registerSharedTranslationRoutes } from './shared-translations';
import { registerMessageSearchRoute } from './messages-search';
import { registerPollRoutes } from './polls';

export { SendMessageBodySchema } from './messages-send';
export { buildAfterWatermarkClause } from './messages-list-query';

/**
 * Enregistre les routes de base de gestion des messages (GET, POST, mark-read, mark-unread)
 */
export function registerMessagesRoutes(
  fastify: FastifyInstance,
  prisma: PrismaClient,
  translationService: MessageTranslationService,
  optionalAuth: any,
  requiredAuth: any
) {
  // Authentification des routes de LECTURE (mark-read / read / mark-unread).
  //
  // `requiredAuth` porte `allowAnonymous: false` et sert tout le reste de ce
  // fichier ; le suivi de lecture est la seule famille qui ne peut pas
  // l'accepter. Un invité de lien partagé lit la conversation (`optionalAuth`
  // sur le GET), y envoie des messages (`optionalAuth` sur le POST) et y réagit
  // (`routes/reactions.ts`), mais se voyait refuser la seule opération qui
  // REMET SON BADGE À ZÉRO — et le serveur lui pousse pourtant ce badge
  // (`emitUnreadCountsToRecipients`, `ROOMS.user(userId ?? id)`). Son compteur
  // ne pouvait donc que monter.
  //
  // `requireAuth: true` reste : c'est « authentifié, avec ou sans compte », pas
  // `optionalAuth` (`requireAuth: false`), qui laisserait passer un appelant
  // sans jeton du tout. Le curseur de lecture est indexé sur `Participant.id`
  // depuis toujours : rien en aval ne suppose un `User`.
  const participantAuth = createUnifiedAuthMiddleware(prisma, {
    requireAuth: true,
    allowAnonymous: true
  });

  const socketIOHandler = fastify.socketIOHandler;
  // Les gestionnaires de la collection d'accusés, construits UNE fois — la
  // diffusion `read-status:updated`, la préférence `showReadReceipts` et le
  // pont ✦ (G-123) sont attachés là-bas, pour les cinq portes d'écriture à la
  // fois. Ce fichier n'en instancie plus aucun collaborateur en propre.
  const receiptsCtx = receiptContext(fastify, prisma);
  const receipts = receiptHandlers(receiptsCtx);

  // `MessagingService` is stateless across requests, so it is built once and
  // reused. The POST /messages handler previously re-imported the module and
  // reconstructed the whole dependency graph (validator, processor,
  // AttachmentService, …) on every send — pure overhead on the send hot path.
  // Construction is lazy so `fastify.notificationService` is read only after
  // it has been decorated (decoration order vs route registration is not
  // guaranteed).
  let messagingService: MessagingService | undefined;
  function getMessagingService(): MessagingService {
    if (!messagingService) {
      // G-8 (#7347) — l'arriéré qu'une réponse marque lu se diffuse avec les
      // MÊMES collaborateurs que les cinq portes d'accusés.
      messagingService = new MessagingService(
        prisma,
        translationService,
        fastify.notificationService,
        () => ({
          io: receiptsCtx.io(),
          prisma,
          readStatusService: receiptsCtx.readStatusService,
          privacyPreferencesService: receiptsCtx.privacyPreferencesService,
          bridgeService: receiptsCtx.bridgeService,
        })
      );
    }
    return messagingService;
  }

  registerMessagesListRoute(fastify, prisma, optionalAuth, receiptsCtx);

  registerMarkReadRoute(fastify, participantAuth, receipts);

  registerSendMessageRoute(fastify, prisma, optionalAuth, getMessagingService, socketIOHandler);

  registerMarkUnreadRoute(fastify, prisma, participantAuth, socketIOHandler);

  registerMessagePinRoutes(fastify, prisma, requiredAuth, socketIOHandler);

  registerMessageViewOnceRoutes(fastify, prisma, requiredAuth, socketIOHandler);

  registerMessageAfterReadRoutes(fastify, prisma, participantAuth);

  registerMessageCaptureRoutes(fastify, prisma, participantAuth);

  registerSharedTranslationRoutes(fastify, prisma, participantAuth);

  registerMessageSearchRoute(fastify, prisma, optionalAuth);

  registerPollRoutes(fastify, prisma, participantAuth, getMessagingService, socketIOHandler);
}
