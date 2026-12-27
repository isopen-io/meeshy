/**
 * Handler Socket.IO pour intégration avec Fastify
 * Point d'entrée pour configurer Socket.IO sur le serveur Fastify
 */

import { setE2EEEnvelopeIOProvider } from '../services/e2ee/envelope-delivery';
import { FastifyInstance } from 'fastify';
import { Server as HTTPServer } from 'http';
import { MeeshySocketIOManager } from './MeeshySocketIOManager';
import { MessageTranslationService } from '../services/message-translation/MessageTranslationService';
import { PrismaClient } from '@meeshy/shared/prisma/client';
import type { GameBlock } from '@meeshy/shared/types/game';
import { logger } from '../utils/logger';
import { socketIOAdminRoutes } from './socketio-admin-routes';
import { setEngagementEmitIOProvider } from '../services/engagement/engagement-emit-registry';
import { setCommunityAdmissionBudgetHost } from '../services/conversations/communitySalonAdmissionBudget';
import { setPairNotificationBudgetRedis } from '../services/notifications/pair-notification-budget';
import { setSocketRateLimitRedis } from '../utils/socket-rate-limit-cluster';
import { setPostRoomAccessProvider } from './postRoomAccess';
import { shareTogetherCuts } from '../services/together/togetherDeps';
import { GameStateBroadcast, setGameStateBroadcast } from '../services/game/GameStateBroadcast';
import { gravedGameRevision } from '../services/game/GameRevision';
import { GameBlockService } from '../services/game/GameBlockService';
import { MissionService, READ_ONLY_CREDIT } from '../services/game/MissionService';
import { PersonalMissionService } from '../services/game/PersonalMissionService';
import { mediaQueueEnabled } from '../services/attachments/media-processing/queue';
import { gatewayLocalMediaRenderer, gatewaySweepEnabled, startGatewayPendingSweep } from '../services/attachments/media-processing/gateway-sweep-runner';
import type { LocalMediaRenderer } from '../services/attachments/media-processing/local-render';
import { mediaReadyPorts } from '../services/attachments/media-processing/ready-listener';
import { MessageAttachmentAltTranslationService } from '../services/attachments/MessageAttachmentAltTranslationService';
import { startMediaReadyListener } from '../services/attachments/media-processing/ready-listener';
import { getSharedOfflineEnqueuer } from '../services/delivery-queue-registry';
import { getCacheStore } from '../services/CacheStore';
import { buildOfficialAgentHost, setOfficialAgentHost } from '../services/official-agent/host';
import { setSessionConnectionsReader } from '../services/SessionService';
import { connectedSessionsOf } from './connectedSessions';

/** Le bloc `game` tel que `GET /me/engagement` le compose : la lecture ne crédite rien (`READ_ONLY_CREDIT`). */
function gameBlockBuilder(prisma: PrismaClient): (userId: string) => Promise<GameBlock | null> {
  const missions = new MissionService(prisma, { creditPoints: READ_ONLY_CREDIT });
  const blocks = new GameBlockService(prisma, { missions, personal: new PersonalMissionService(prisma, { missions }) });
  return (userId) => blocks.build({ userId });
}

export class MeeshySocketIOHandler {
  private socketIOManager: MeeshySocketIOManager | null = null;

  private mediaReadyListener: { close(): Promise<void> } | null = null;
  private mediaPendingSweep: { close(): void } | null = null;
  private localMediaRenderer: LocalMediaRenderer | null = null;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly translationService: MessageTranslationService
  ) {
    // Ne pas initialiser le manager ici, attendre setupSocketIO
  }

  /**
   * Configure Socket.IO sur l'instance Fastify
   */
  public async setupSocketIO(fastify: FastifyInstance): Promise<void> {
    // Récupérer le serveur HTTP sous-jacent de Fastify
    const httpServer = fastify.server as HTTPServer;

    // Initialiser Socket.IO avec le serveur HTTP et translationService
    this.socketIOManager = new MeeshySocketIOManager(httpServer, this.prisma, this.translationService);
    await this.socketIOManager.initialize();
    // Les crédits d'engagement annoncent « N (M) 🔥 » au crédité (#8906).
    setEngagementEmitIOProvider(() => this.socketIOManager?.getIO());
    // L'invitation dans un appel paie les seaux des ajouts de CE serveur (#20740).
    setCommunityAdmissionBudgetHost(fastify);
    // Les budgets de mention et de réaction par PAIRE sont ceux de la grappe,
    // pas ceux d'un processus (#21078) : sans ce Redis, chaque passerelle
    // rouvrirait son propre « 5 par minute ». Posé ici parce que
    // `NotificationService` n'est pas servi par une route Fastify — même
    // raison, et même endroit, que le seau des ajouts juste au-dessus.
    setPairNotificationBudgetRedis(fastify.redis ?? null);
    // Les 48 budgets Socket.IO suivent la même règle (#21946) : leur fenêtre
    // vivait dans une `Map` d'instance, donc « 20 envois par minute » valait
    // 20·N — et un redéploiement remettait tous les seaux à zéro. Même client,
    // donc les mêmes clés pour toutes les passerelles. Sans hôte, la fenêtre
    // LOCALE tient la garde : la dégradation est le plafond d'avant le lot, pas
    // l'absence de plafond (cf. `socket-rate-limit-cluster.ts`).
    setSocketRateLimitRedis(fastify.redis ?? null);
    // Un hôte NUL retombe sur le repli mémoire, donc sur le plafond par
    // PROCESSUS que #21078 vient de retirer — et il le ferait en silence, la
    // prémisse du lot disparaissant sans une ligne de journal. On le DIT, et
    // plus fort en production, où c'est une anomalie de déploiement.
    if (!fastify.redis) {
      const message =
        'Budgets de notification par paire ET de débit Socket.IO SANS Redis : les plafonds redeviennent par processus (#21078, #21946)';
      if (process.env.NODE_ENV === 'production') logger.error(message);
      else logger.warn(message);
    }
    // Les salles de publication se rejugent quand une Connaissance automatique tombe (#7416).
    setPostRoomAccessProvider(() => ({ io: this.socketIOManager?.getIO(), prisma: this.prisma }));
    // Les enveloppes libsignal partent vers la room de LEUR appareil (#3706).
    setE2EEEnvelopeIOProvider(() => this.socketIOManager?.getIO());
    setSessionConnectionsReader((userId) => connectedSessionsOf(this.socketIOManager?.getIO(), userId), {
      in: (room) => ({ fetchSockets: async () => (await this.socketIOManager?.getIO().in(room).fetchSockets()) ?? [] }),
    });
    // Une séance « ensemble » s'arrête dans le geste qui ferme sa porte, dès le démarrage (#17022).
    shareTogetherCuts({ prisma: this.prisma, io: () => this.socketIOManager?.getIO() });
    // L'agent privé répond par ce manager, et compte ses questions dans le même Redis (#24284).
    setOfficialAgentHost(buildOfficialAgentHost({ prisma: this.prisma, redis: fastify.redis ?? null, manager: this.socketIOManager }));
    // L'état du jeu se propage aux appareils du compte après chaque écriture (#10900).
    setGameStateBroadcast(
      new GameStateBroadcast({
        io: () => this.socketIOManager?.getIO() ?? undefined,
        build: gameBlockBuilder(this.prisma),
        // La révision GRAVÉE du compte (#10912), lue avant le bloc : jamais l'heure de l'émission.
        revision: (userId) => gravedGameRevision(this.prisma, userId),
      }),
    );

    // Les deux gestes d'administration vivent dans `socketio-admin-routes.ts`
    // et se MONTENT ici, plutôt que d'être déclarés en ligne. La raison n'est
    // pas cosmétique : cette méthode est appelée par `MeeshyServer.start()`
    // AVANT `setupRoutes()`, donc hors de `registerAllRoutes` — le seul graphe
    // que `route-manifest/collect.ts` monte. Déclarées ici, ces quatre routes
    // étaient SERVIES et invisibles au manifeste, au catalogue client qui en
    // dérive et à tout audit qui s'y appuie (#4376). Extraites en plugin, le
    // collecteur monte EXACTEMENT le même objet que la production.
    //
    // `getManager` plutôt que le manager lui-même : il vient d'être construit
    // ci-dessus, mais le collecteur n'en a aucun — un accesseur sert les deux
    // sans qu'aucun ait à fabriquer l'autre.
    await fastify.register(socketIOAdminRoutes, {
      getManager: () => this.socketIOManager,
    });

    this.startMediaPipelines(this.socketIOManager);

    logger.info('✅ Socket.IO configuré et routes ajoutées');
  }

  /** Le rendu de fond des médias (#13984) ; nul tant que la file est éteinte. */
  getLocalMediaRenderer(): LocalMediaRenderer | null {
    return this.localMediaRenderer;
  }

  /**
   * Les trois chemins qui republient une pièce rendue ou traduite. Leurs
   * dépendances (file de livraison Redis, bail) ne se construisent que si l'un
   * d'eux est allumé : éteints, la passerelle ne touche pas à Redis pour eux.
   */
  private startMediaPipelines(manager: MeeshySocketIOManager): void {
    // #11264 — les médias rendus par le worker se signalent ici (file allumée seulement).
    const listenerRedisUrl = mediaQueueEnabled() ? process.env.REDIS_URL : undefined;
    // R1 — sans worker vivant, ou file mise à l'arrêt (`MEDIA_QUEUE=drain`),
    // la passerelle reprend elle-même les pièces restées `pending`.
    const sweepOn = gatewaySweepEnabled();
    // #12333 — la description d'une pièce traduite par NLLB rejoint ses
    // lecteurs par `message:attachment-updated`, sous la loi de `servedDescription`.
    const zmqClient = this.translationService.getZmqClient();
    if (!listenerRedisUrl && !sweepOn && !zmqClient) return;

    const mediaDeps = {
      prisma: this.prisma,
      io: manager.getIO() as never,
      // #18616 — la file se RÉSOUT, elle ne se construit pas. Une seconde
      // instance partage la tranche Redis (donc le cas nominal marche) et
      // possède sa PROPRE tranche mémoire — celle qu'emprunte toute entrée
      // écrite pendant un hoquet Redis. Sur cette tranche-là, ni le drain
      // (`this.deliveryQueue` du manager), ni la purge d'un message détruit
      // (`getSharedDeliveryQueue`), ni le balayage de TTL n'arrivaient jamais :
      // la transcription d'un message brûlé y survivait, et l'enrichissement
      // d'un vocal pour un destinataire hors ligne n'en sortait jamais.
      //
      // Résolue par un ACCESSEUR et non une fois pour toutes : l'enregistrement
      // (`setSharedDeliveryQueue`, constructeur de `server.ts`) précède bien ce
      // câblage, mais un ordre d'initialisation n'est pas une garantie qu'on
      // puisse relire ici — et un `undefined` capturé figerait le pipeline
      // média hors de la file pour toute la vie du processus.
      get deliveryQueue() {
        return getSharedOfflineEnqueuer() ?? null;
      },
      connectedUsers: () => manager.getReachability(),
      socialEvents: () => manager.getSocialEventsHandler(),
      leaseStore: getCacheStore(),
    };
    if (listenerRedisUrl) {
      this.mediaReadyListener = startMediaReadyListener(mediaDeps, listenerRedisUrl);
      // #13984 — sans worker qui bat, la porte tus rend ici, après sa réponse.
      this.localMediaRenderer = gatewayLocalMediaRenderer(mediaDeps);
    }
    if (sweepOn) {
      this.mediaPendingSweep = startGatewayPendingSweep(mediaDeps);
    }
    if (zmqClient) {
      const ports = mediaReadyPorts(mediaDeps);
      MessageAttachmentAltTranslationService.init(this.prisma, zmqClient, async (attachmentId) => {
        const attachment = await ports.loadMessageAttachment(attachmentId);
        const conversationId = attachment?.message?.conversationId;
        if (attachment?.messageId && conversationId) {
          await ports.emitAttachmentUpdated({ conversationId, messageId: attachment.messageId, attachment });
        }
      });
    }
  }

  /**
   * Ferme le temps réel à l'arrêt de la passerelle (#8297) : les appels passent
   * d'abord en mode arrêt — la rafale de déconnexions qui suit n'est pas un
   * raccrochage, le média pair-à-pair continue —, puis les sockets tombent et
   * les clients se reconnectent aussitôt à la nouvelle instance.
   */
  public async close(): Promise<void> {
    const manager = this.socketIOManager;
    if (!manager) return;
    try {
      const calls = manager.getCallEventsHandler();
      calls.prepareForShutdown();
      calls.destroy();
      manager.getCallService().destroy();
      logger.info('✓ Call handler set to shutdown mode (active calls preserved for reconnect)');
    } catch (error) {
      logger.warn('⚠️ Could not set call handler shutdown mode', error);
    }
    await this.mediaReadyListener?.close().catch((error: unknown) => logger.warn('⚠️ Media ready listener close failed', error));
    this.mediaPendingSweep?.close();
    await manager.close();
    logger.info('✓ Socket.IO closed (clients reconnect to the new instance)');
  }

  /**
   * Accès au manager Socket.IO pour des opérations avancées
   */
  public getManager(): MeeshySocketIOManager | null {
    return this.socketIOManager;
  }

  /**
   * Diffuse un nouveau message aux participants de la conversation.
   *
   * Délègue au broadcast par-conversation du manager, qui émet `message:new`
   * vers `ROOMS.conversation(id)`. Les clients (iOS, web) n'écoutent que
   * `message:new` : émettre `system:message` globalement (ancien comportement)
   * ne mettait jamais à jour la conversation ouverte en temps réel.
   */
  public async broadcastMessage(message: any, conversationId: string): Promise<void> {
    try {
      if (this.socketIOManager) {
        await this.socketIOManager.broadcastMessage(message, conversationId);
      }
    } catch (error) {
      logger.error('Erreur broadcast message:', error);
    }
  }

  /**
   * Méthode pour obtenir la liste des utilisateurs connectés
   */
  public getConnectedUsers(): string[] {
    try {
      if (this.socketIOManager) {
        return this.socketIOManager.getConnectedUsers();
      }
      return [];
    } catch (error) {
      logger.error('Erreur récupération utilisateurs connectés:', error);
      return [];
    }
  }
}
