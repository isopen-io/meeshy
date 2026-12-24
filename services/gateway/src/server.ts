/**
 * Meeshy Fastify Gateway Server
 *
 * A clean, professional WebSocket + REST API gateway for translation services
 * Architecture: Frontend (WebSocket/REST) ↔ Gateway (Fastify) ↔ Translation Service (ZMQ)
 *
 * @version 1.0.0
 * @author Meeshy Team
 */

// Load environment configuration first
import './env';

import fastify, { FastifyInstance, FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import jwt from '@fastify/jwt';
import sensible from '@fastify/sensible'; // Ajout pour httpErrors
import multipart from '@fastify/multipart';
import { MAX_DIRECT_UPLOAD_FILES } from '@meeshy/shared/types/attachment';
import { largestUploadCeiling, uploadLimitPolicyFromEnv } from './services/attachments/upload-admission';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import { configureAtRestFileAccess } from './services/attachments/atRest/atRestFiles';
import { atRestFileAccessFor } from './services/attachments/atRest/atRestFileAccessFor';
import { startTranslatorForget } from './services/translatorForgetBootstrap';
import { startAtRestFileSweep } from './jobs/at-rest-file-sweep';
import { startBioTranslation } from './services/profile/BioTranslationService';
import { startFriendRequestMessageTranslation } from './services/friend-requests/FriendRequestMessageTranslationService';
import { PrismaClient } from '@meeshy/shared/prisma/client';
import { GATEWAY_PRISMA_OPTIONS, logPrismaErrors } from './utils/prisma-error-log';
// Extrait dans `./gateway-logger` pour que `route-registration.ts` puisse
// logger sans importer `server.ts` (effets de bord au chargement du module —
// voir le commentaire en tête de `route-registration.ts`).
import { logger } from './gateway-logger';
import { getJwtSecret } from './utils/secrets';
import { readerKeySecret } from './services/posts/readerKey';
import { schemaValidationErrorResponse } from './utils/schema-validation-error';
import { contentTypeParserErrorResponse } from './utils/content-type-parser-error';
import { rateLimitRefusalResponse } from './utils/rate-limit-refusal';
import * as fs from 'fs';
import * as path from 'path';
import { MessageTranslationService } from './services/message-translation/MessageTranslationService';
import { setSharedTranslationCache } from './services/message-translation/translationCacheRegistry';
import { MessagingService } from './services/MessagingService';
import { MentionService } from './services/MentionService';
import { StatusService } from './services/StatusService';
import { createUnifiedAuthMiddleware } from './middleware/auth';
import { registerGlobalRateLimiter } from './middleware/rate-limiter';
import { registerClientMutationIdHook } from './middleware/clientMutationId';
import { registerRouteUsageHook } from './plugins/route-usage.plugin';
import { registerRequestTimingHooks } from './plugins/request-timing.plugin';
import { redactReaderFileUrl } from './utils/redact-reader-file-url';
import { createDeviceLocaleMiddleware } from './middleware/deviceLocale';
import { createDeviceCountryMiddleware } from './middleware/deviceCountry';
import { requestIdPlugin } from './middleware/request-id';
import { CORS_METHODS, CORS_EXPOSED_HEADERS } from './config/cors-methods';
import { writeCrashLog } from './utils/crash-log';
import { createShutdownDrain, registerShutdownDrain, resolveDrainMs, runTwoPhaseShutdown } from './utils/shutdown-drain';
import { fastifyCorsOrigin, isCorsRejection, CORS_REJECTION_MESSAGE } from './config/cors-origins';
import { conditionalGetOnSend } from './utils/etag';
import { resolveTrustProxy } from './config/trust-proxy';
import { clientLogContext } from './utils/client-log-context';
import { MutationLogService } from './services/MutationLogService';
// L'enregistrement des routes REST (~50 fichiers) vit dans `./route-registration`,
// un module SANS effet de bord au chargement (voir le commentaire en tête de
// ce fichier) — nécessaire pour que le test de garde des routes puisse
// l'importer sans déclencher `meeshyServer.start()`.
import { registerAllRoutes } from './route-registration';
import { canonicaliserCheminsOpenApi } from './utils/openapi-canonical-paths';
import { InitService } from './services/InitService';
import { bootstrapDatabase } from './services/database-bootstrap';
import { MeeshySocketIOHandler } from './socketio/MeeshySocketIOHandler';
import { CallCleanupService } from './services/CallCleanupService';
import { shutdownEncryptionService } from './services/EncryptionService';
import { MultiLevelJobMappingCache } from './services/MultiLevelJobMappingCache';
import { getCacheStore } from './services/CacheStore';
import { BackgroundJobsManager } from './jobs';
import { backfillSearchTokens } from './jobs/backfill-search-tokens';
import { demarrerSondeDeTypage, type SondeDeTypage } from './services/schema-drift.service';
import { EmailService } from './services/EmailService';
import { RedisDeliveryQueue } from './services/RedisDeliveryQueue';
import { setSharedDeliveryQueue } from './services/delivery-queue-registry';
import { gatewayDeliveryQueueSealer } from './services/deliveryQueueSealing';
import { startGatewayInstanceCensus } from './services/gatewayInstanceCensus';
import { TusCleanupService } from './services/TusCleanupService';
import { ExpiredMessagesCleanupService } from './services/ExpiredMessagesCleanupService';
import { messageLifetimeJobs, type MessageLifetimeJobs } from './services/messaging/messageLifetimeJobs';
import { EphemeralRecipientExpiryService } from './services/EphemeralRecipientExpiryService';
import { setEphemeralCountdownIOResolver } from './socketio/ephemeralCountdownAnnouncer';
import { emitConversationActivityUpdate } from './socketio/emitConversationActivityUpdate';
import { ExpiredStoriesCleanupService } from './services/ExpiredStoriesCleanupService';
import { ExpiredShareLinksCleanupService } from './services/ExpiredShareLinksCleanupService';
import { OrphanMediaCleanupService } from './services/storage/OrphanMediaCleanupService';
import { MediaService } from './services/MediaService';
import { ZmqAgentClient } from './services/zmq-agent/ZmqAgentClient';
import { agentInternalTokenConfigured } from './services/AgentHttpClient';
import { warnPushConfiguration } from './services/push-transport-config';
import { typedErrorResponse } from './errors/custom-errors';
import { prismaRecipientAddressLookup, registerEmailRecipientLookup } from './services/email/recipient-policy';

// ============================================================================
// CONFIGURATION & ENVIRONMENT
// ============================================================================

interface Config {
  isDev: boolean;
  jwtSecret: string;
  port: number;
  databaseUrl: string;
  nodeEnv: string;
}

function loadConfiguration(): Config {
  const nodeEnv = process.env.NODE_ENV || 'development';
  const isDev = nodeEnv === 'development';
  // #10483 — la clé de lecteur anonyme : sans secret en production, refuser de
  // démarrer plutôt que de recompter tous les lecteurs à chaque redémarrage.
  readerKeySecret();
  return {
    nodeEnv,
    isDev,
    jwtSecret: getJwtSecret(),
    port: parseInt(process.env.PORT || process.env.GATEWAY_PORT || '3000'),
    databaseUrl: process.env.DATABASE_URL || ''
  };
}

const config = loadConfiguration();

// ============================================================================
// LOGGER SETUP (voir `./gateway-logger`)
// ============================================================================

// ============================================================================
// TYPE DEFINITIONS
// ============================================================================

// Fastify type extensions
declare module 'fastify' {
  interface FastifyInstance {
    prisma: PrismaClient;
    translationService: MessageTranslationService;
    socketIOHandler: MeeshySocketIOHandler;
    jobMappingCache: MultiLevelJobMappingCache;
    authenticate: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
}

// ============================================================================
// SERVICES INITIALIZATION
// ============================================================================

class MeeshyServer {
  private server: FastifyInstance;
  private prisma: PrismaClient;
  private translationService: MessageTranslationService;
  private messagingService: MessagingService;
  private mentionService: MentionService;
  private statusService: StatusService;
  private socketIOHandler: MeeshySocketIOHandler;
  private callCleanupService: CallCleanupService;
  private backgroundJobs: BackgroundJobsManager;
  private jobMappingCache: MultiLevelJobMappingCache;
  private tusCleanup: TusCleanupService;
  private expiredStoriesCleanup: ExpiredStoriesCleanupService;
  private expiredMessagesCleanup: ExpiredMessagesCleanupService;
  private messageLifetimeJobs: MessageLifetimeJobs;
  private ephemeralRecipientExpiry: EphemeralRecipientExpiryService;
  private expiredShareLinksCleanup: ExpiredShareLinksCleanupService;
  private orphanMediaCleanup: OrphanMediaCleanupService;
  private deliveryQueue: RedisDeliveryQueue;
  private agentClient: ZmqAgentClient | null = null;

  /** Sonde de dérive de typage (#4243) — démarrée avec les crons, arrêtée avec eux. */
  private sondeDeTypage: SondeDeTypage | null = null;

  constructor() {
    // Check if HTTPS mode is enabled
    const useHttps = process.env.USE_HTTPS === 'true';

    if (useHttps) {
      // HTTPS mode - load SSL certificates
      const certPath = path.join(__dirname, '..', '..', '..', 'apps', 'web', '.cert');
      const keyPath = path.join(certPath, 'localhost-key.pem');
      const certFilePath = path.join(certPath, 'localhost.pem');

      if (!fs.existsSync(keyPath) || !fs.existsSync(certFilePath)) {
        logger.error('❌ SSL certificates not found for HTTPS mode!');
        logger.error(`   Expected certificates at: ${certPath}`);
        logger.error('   The frontend certificates will be used for the gateway.');
        logger.error('   Ensure apps/web/.cert/ contains the certificates.');
        process.exit(1);
      }

      this.server = fastify({
        logger: false, // We use Winston instead
        disableRequestLogging: !config.isDev,
        bodyLimit: 50 * 1024 * 1024, // 50MB pour les fichiers audio volumineux
        // Sans cette option, `request.ip` est l'adresse du conteneur Traefik —
        // la MÊME pour tous les appelants — et toute limitation « par IP » se
        // réduit à un seau unique pour la plateforme (#4137). Cf.
        // `config/trust-proxy.ts` pour la raison du nombre plutôt que `true`.
        trustProxy: resolveTrustProxy(),
        https: {
          key: fs.readFileSync(keyPath),
          cert: fs.readFileSync(certFilePath),
        },
        ajv: {
          customOptions: {
            strict: 'log' as const, // Allow unknown keywords like 'example' (for OpenAPI documentation)
            keywords: ['example'] // Explicitly allow 'example' keyword
          }
        }
      }) as FastifyInstance;

      logger.info('🔒 Gateway starting in HTTPS mode');
    } else {
      // HTTP mode (default)
      this.server = fastify({
        logger: false, // We use Winston instead
        disableRequestLogging: !config.isDev,
        bodyLimit: 50 * 1024 * 1024, // 50MB pour les fichiers audio volumineux
        // Mode NOMINAL en production : le gateway est derrière Traefik. Voir
        // le commentaire de la branche HTTPS ci-dessus et #4137.
        trustProxy: resolveTrustProxy(),
        ajv: {
          customOptions: {
            strict: 'log' as const, // Allow unknown keywords like 'example' (for OpenAPI documentation)
            keywords: ['example'] // Explicitly allow 'example' keyword
          }
        }
      }) as FastifyInstance;

      logger.info('🌐 Gateway starting in HTTP mode');
    }

    const stripDataUri = (v: string | null | undefined) => (v?.startsWith('data:') ? null : v ?? null);
    this.prisma = logPrismaErrors(new PrismaClient(GATEWAY_PRISMA_OPTIONS)).$extends({
      result: {
        user: {
          avatar: { needs: { avatar: true }, compute: (u) => stripDataUri(u.avatar) },
          banner: { needs: { banner: true }, compute: (u) => stripDataUri(u.banner) },
        },
        conversation: {
          avatar: { needs: { avatar: true }, compute: (c) => stripDataUri(c.avatar) },
        },
      },
    }) as unknown as PrismaClient;

    registerEmailRecipientLookup(prismaRecipientAddressLookup(this.prisma)); // #8238 — garde centrale des e-mails
    configureAtRestFileAccess(atRestFileAccessFor(this.prisma)); // #13100 — les fichiers scellés au repos s'ouvrent par ce processus
    this.statusService = new StatusService(this.prisma); // requis par AuthMiddleware

    // Initialiser le cache multi-niveau partagé pour les mappings de jobs (avant MessageTranslationService)
    this.jobMappingCache = new MultiLevelJobMappingCache(getCacheStore());

    // Initialiser le service de traduction avec le cache partagé
    this.translationService = new MessageTranslationService(this.prisma, this.jobMappingCache);
    setSharedTranslationCache(this.translationService); // #16557 — un retrait purge la copie en mémoire de ses traductions

    // Initialiser le service de messaging
    this.messagingService = new MessagingService(this.prisma, this.translationService);

    // Initialiser le service de mentions
    this.mentionService = new MentionService(this.prisma);

    // Initialiser le handler Socket.IO avec l'instance de translationService qui reçoit les événements ZMQ
    this.socketIOHandler = new MeeshySocketIOHandler(
      this.prisma,
      this.translationService // ← Instance initialisée qui reçoit les événements ZMQ
    );

    // Initialiser le service de nettoyage automatique des appels
    this.callCleanupService = new CallCleanupService(this.prisma);

    // Initialiser la delivery queue Redis
    // #19947 — le recensement atteste l'instance unique sans laquelle la file ne garde aucun clair dans le tas.
    this.deliveryQueue = new RedisDeliveryQueue(getCacheStore(), gatewayDeliveryQueueSealer(this.prisma), { soleInstance: startGatewayInstanceCensus(getCacheStore()) });
    // #16706 — l'instance VIVANTE est celle-ci : `manager.setDeliveryQueue` la fait descendre
    // jusqu'aux quatre handlers qui enfilent, donc la seule dont la tranche MÉMOIRE porte des
    // entrées de message. Les sites qui détruisent un contenu la retrouvent par le registre
    // (`applyMessageRemovalEffects`, la purge de vue unique) : aucun ne reçoit la file en
    // paramètre, et une purge qu'un appelant peut omettre n'est pas une purge.
    //
    // #18616 — cette phrase a été FAUSSE pendant tout ce temps :
    // `MeeshySocketIOHandler.startMediaPipelines` construisait une seconde
    // instance pour les quatre déclencheurs de `message:attachment-updated`.
    // Elle est désormais tenue par un cliquet, parce qu'un doc-comment posé à
    // l'endroit exact où l'on irait vérifier est une AFFIRMATION et ne rougit
    // jamais : `socketio/__tests__/delivery-queue-door-sweep.ts`
    // (`sweepDeliveryQueueConstructions`) gèle `server.ts` comme SEUL site de
    // construction de production.
    setSharedDeliveryQueue(this.deliveryQueue);

    // Initialiser les background jobs (cleanup, digest, etc.)
    const emailService = new EmailService();
    // #19538 — l'io est relu à chaque passe : le rattrapage des Connaissances
    // démarre avec les jobs, Socket.IO peut encore être en train de monter.
    this.backgroundJobs = new BackgroundJobsManager(this.prisma, emailService, this.deliveryQueue, {
      resolveIO: () => this.socketIOHandler.getManager()?.getIO(),
    });

    // Rattrapage des jetons de recherche (#4159), en arrière-plan : une route
    // de recherche adossée à un index vide ne trouve personne, et le
    // rattrapage doit donc précéder l'usage. Il n'est PAS derrière une garde de
    // premier boot — le dépôt a déjà payé ce piège avec `ensurePostGeoIndex`,
    // restée sous `shouldInitialize()` et jamais exécutée en production.
    void backfillSearchTokens(this.prisma).catch((error: unknown) =>
      // Message EXPLICITE, avec sa conséquence : un `error` opaque a laissé ce
      // rattrapage échouer en silence au premier déploiement — la colonne est
      // restée vide sur les 222 comptes, et la recherche ne trouvait personne.
      // Un journal qui ne dit pas ce qui est cassé ne signale rien.
      logger.error(
        '[BackfillSearchTokens] rattrapage INTERROMPU — la recherche de personnes ne trouvera personne tant que la colonne `searchTokens` est vide',
        { error: error instanceof Error ? { name: error.name, message: error.message } : error }
      )
    );

    // Initialiser le service de nettoyage des uploads tus incomplets
    this.tusCleanup = new TusCleanupService();

    // Cron de purge des stories expirees (soft-delete passe le `expiresAt`,
    // hard-delete au-dela de la fenetre de retention).
    this.expiredStoriesCleanup = new ExpiredStoriesCleanupService(this.prisma);

    // Cron de destruction des messages autodestructibles echus. Sans lui,
    // `expiresAt` n'existait que dans l'UI des clients : le clair restait servi
    // par les lectures indefiniment apres l'echeance.
    // `resolveManager` est PARESSEUX : le manager Socket.IO n'existe pas encore
    // a cet instant (il est cree par `socketIOHandler.initialize()`), et une
    // capture ici retiendrait `null` pour toujours.
    this.expiredMessagesCleanup = new ExpiredMessagesCleanupService(this.prisma, {
      resolveManager: () => this.socketIOHandler.getManager(),
    });

    // #26334, #26336 — la durée de vie d'une conversation : la fin d'un message s'annonce, puis son contenu quitte la base.
    this.messageLifetimeJobs = messageLifetimeJobs(this.prisma, { resolveManager: () => this.socketIOHandler.getManager() });

    // #7451 — l'echeance PAR DESTINATAIRE d'un ephemere : `message:expired`
    // vers `user:<u>` SEUL et retrait de SES bannieres a `D(u)`, une heure
    // avant que le balayage ci-dessus ne detruise le contenu pour tout le
    // monde. Deux balayages parce que deux invariants : l'un met hors de vue
    // par lecteur, l'autre detruit une fois pour toutes.
    this.ephemeralRecipientExpiry = new EphemeralRecipientExpiryService(this.prisma, {
      resolveIO: () => this.socketIOHandler.getManager()?.getIO(),
    });

    // Le decompte demarre au fond du gel des accuses de reception, ou trois des
    // cinq chemins n'ont aucun `io` a leur disposition. Meme patron, meme raison
    // et meme paresse que ci-dessus : le manager n'existe pas encore.
    setEphemeralCountdownIOResolver(() => this.socketIOHandler.getManager()?.getIO());

    // Cron de révocation des liens de partage échus (#4195, suite de #4194).
    // `expiresAt` n'est le geste de personne : sans ce balayage, un invité
    // entré avant l'échéance gardait sa socket dans la room de conversation
    // indéfiniment après elle. Résolveurs PARESSEUX, même raison ; #16711 : sorties de salon rattrapées.
    this.expiredShareLinksCleanup = new ExpiredShareLinksCleanupService(this.prisma, {
      resolveIO: () => this.socketIOHandler.getManager()?.getIO(),
      resolveManager: () => this.socketIOHandler.getManager(),
      resolveSalonExitHandler: () => this.socketIOHandler,
    });
    // SOTA audit Pilier 4 — outbox-based ghost media file cleanup. Reaps
    // any orphaned files left behind by partial uploads or crashed
    // transactions (e.g. story repost media snapshots that never made it
    // to the final Post.media row).
    this.orphanMediaCleanup = new OrphanMediaCleanupService(this.prisma, new MediaService());

    // Expose emailService for use in routes (friend requests, etc.)
    this.server.decorate('emailService', emailService);
  }

  // --------------------------------------------------------------------------
  // MIDDLEWARE SETUP
  // --------------------------------------------------------------------------

  private async setupMiddleware(): Promise<void> {
    logger.info('Setting up middleware...');

    // Distributed tracing: attaches X-Request-ID to every request/response.
    // Registered first so all subsequent plugins and hooks see request.id.
    await this.server.register(requestIdPlugin);

    // Register sensible plugin for httpErrors
    await this.server.register(sensible);

    // Bandwidth sprint Phase D6 — app-wide conditional GET (ETag/304).
    // The ETag is computed over the logical (uncompressed) body — Traefik
    // compresses downstream — and an unchanged GET short-circuits to a
    // body-less 304. Generalizes the per-route `sendWithETag` to every
    // eligible read without touching handlers; routes that already set an
    // ETag or `max-age` are left untouched.
    this.server.addHook('onSend', conditionalGetOnSend);

    // HTTP response compression is handled by Traefik (`compress@file`
    // middleware, infrastructure/docker/compose/config/dynamic.yaml), NOT by
    // @fastify/compress. Incident 2026-06-11: the global @fastify/compress
    // onSend hook replaces the payload with a stream; every `async (req,
    // reply) => { sendSuccess(reply, …) }` handler then resolves `undefined`
    // while that stream is still in flight, Fastify issues a second
    // `reply.send(undefined)` and the client receives `content-encoding` with
    // an EMPTY body (plus ERR_HTTP_HEADERS_SENT unhandled rejections). Do not
    // re-register a payload-stream-replacing onSend hook unless every handler
    // returns `reply`. Route-level `compress: false` markers were kept as
    // documentation on media/Range routes.

    // Register multipart plugin for file uploads
    await this.server.register(multipart, {
      limits: {
        // #11266 — le plus grand plafond par type ; celui du rôle se juge dans la route.
        fileSize: largestUploadCeiling(uploadLimitPolicyFromEnv()),
        files: MAX_DIRECT_UPLOAD_FILES,
      },
    });

    // Security headers
    await this.server.register(helmet, {
      contentSecurityPolicy: config.isDev ? false : {
        directives: {
          // Permet l'affichage des PDFs dans des iframes depuis meeshy.me
          'frame-ancestors': ["'self'", 'https://meeshy.me', 'https://www.meeshy.me'],
          'default-src': ["'self'"],
          'base-uri': ["'self'"],
          'font-src': ["'self'", 'https:', 'data:'],
          'form-action': ["'self'"],
          'frame-src': ["'self'"],
          'img-src': ["'self'", 'data:', 'https:'],
          'object-src': ["'none'"],
          'script-src': ["'self'"],
          'script-src-attr': ["'none'"],
          'style-src': ["'self'", 'https:', "'unsafe-inline'"],
          'upgrade-insecure-requests': []
        }
      }
    });

    // Global error handler
    this.server.setErrorHandler(async (error, request, reply) => {
      // Un refus CORS n'est pas une panne serveur (#6591). `onRejected` l'a
      // déjà journalisé en WARN au moment de la décision (`config/cors-origins.ts`) ;
      // le relever ICI en ERROR, sous un 500, était tout le bruit mesuré en
      // production — 64 lignes en 25 minutes, toutes depuis des outils locaux
      // visant l'hôte de production, zéro utilisateur réel touché. Cette
      // branche doit précéder le `logger.error` ci-dessous : c'est lui qui
      // produisait la ligne ERROR.
      if (isCorsRejection(error)) {
        return reply.code(403).send({
          success: false,
          error: 'CORS Rejected',
          message: CORS_REJECTION_MESSAGE,
          code: 'CORS_REJECTED'
        });
      }

      // Refus de SCHÉMA (Ajv, avant le handler) : Fastify le marque par
      // `err.validation`. Sans cette branche il tombait dans le repli
      // générique et ressortait en « Internal Server Error / An unexpected
      // error occurred » sous un code 400 — le client apprenait qu'il avait
      // tort, jamais sur quoi. C'est ce qui rendait illisible le refus de
      // `POST /auth/register` le 2026-08-18.
      //
      // Elle passe AVANT la branche typée : un refus d'Ajv n'est pas une
      // `BaseAppError`, mais il porte `statusCode: 400` et serait donc happé
      // par tout repli qui lit ce champ.
      //
      // Et elle passe AVANT `logger.error` (#8082) : un refus de schéma est
      // une saisie du client, pas une panne. Journalisé en ERROR « Uncaught
      // error in request handler », un pseudo de 17 caractères accusait le
      // serveur — le bruit que #6591 a retiré pour les refus CORS.
      const schemaRefusal = schemaValidationErrorResponse(error);
      if (schemaRefusal) {
        logger.warn('Schema validation refused request', {
          module: 'ErrorHandler',
          func: 'setErrorHandler',
          path: redactReaderFileUrl(request.url),
          method: request.method,
          fields: schemaRefusal.details.map(({ field }) => field)
        });
        const { statusCode: refusStatus, ...corpsRefus } = schemaRefusal;
        return reply.code(refusStatus).send(corpsRefus);
      }

      // Refus du PARSEUR DE CORPS (#8052) : type de contenu non pris en charge
      // (415), corps JSON vide ou illisible (400), corps trop gros (413). Une
      // saisie du client, pas une panne — même raison et même place que le
      // refus de schéma ci-dessus : avant `logger.error`, sans quoi chaque
      // requête mal formée accusait le serveur et masquait les vrais 500.
      const parserRefusal = contentTypeParserErrorResponse(error);
      if (parserRefusal) {
        logger.warn('Body parser refused request', {
          module: 'ErrorHandler',
          func: 'setErrorHandler',
          path: redactReaderFileUrl(request.url),
          method: request.method,
          code: parserRefusal.code
        });
        return reply.code(parserRefusal.statusCode).send({
          success: false,
          error: parserRefusal.error,
          message: parserRefusal.message,
          code: parserRefusal.code
        });
      }

      // Refus de DÉBIT (#11462) : un objet nu `statusCode: 429` lancé par
      // @fastify/rate-limit. Même raison et même place que les deux refus
      // ci-dessus — une défense normale du produit, pas une panne.
      const rateRefusal = rateLimitRefusalResponse(error);
      if (rateRefusal) {
        logger.warn('Rate limit refused request', {
          module: 'ErrorHandler',
          func: 'setErrorHandler',
          path: redactReaderFileUrl(request.url),
          method: request.method,
          code: rateRefusal.code
        });
        return reply.code(rateRefusal.statusCode).send({
          success: false,
          error: rateRefusal.error,
          message: rateRefusal.message,
          code: rateRefusal.code
        });
      }

      logger.error('Uncaught error in request handler', {
        module: 'ErrorHandler',
        func: 'setErrorHandler',
        error: error instanceof Error ? {
          message: error.message,
          stack: error.stack,
          name: error.name
        } : error,
        path: redactReaderFileUrl(request.url),
        method: request.method
      });
      // TypeScript may treat catch variables as 'unknown' (useUnknownInCatchVariables).
      // Cast to `any` once to safely access error properties below.
      const err: any = error as any;

      // Ce gestionnaire ne pose plus AUCUN champ que `errorResponseSchema` ne
      // DÉCLARE (#4689). Il y posait `timestamp` et `statusCode` sur les deux
      // branches typées, `details` sur deux des trois 413, `stack` sur le
      // repli. `fast-json-stringify` ne supprime que là où un schéma EXISTE :
      // une route qui déclarait consciencieusement son 4xx servait donc MOINS
      // qu'une route qui ne déclarait rien — le geste vertueux était celui qui
      // faisait perdre des champs, sur 595 déclarations de statut. Mesuré
      // avant de retirer : aucun des trois clients ne lit `statusCode` ni
      // `timestamp` dans un corps d'erreur, et le statut HTTP porte déjà
      // l'information de `statusCode` pour tout le monde, y compris pour qui
      // ne décode pas le corps. Le lien « ce qui PART ⊆ ce qui est DÉCLARÉ »
      // est gardé : `__tests__/security/global-error-handler-field-closure-guard.test.ts`.


      // TOUTE la hiérarchie typée, en UNE branche (#4212).
      //
      // Trois sous-classes sur dix-neuf avaient la leur ; les seize autres
      // tombaient dans le repli générique. Celui-ci lit bien `err.statusCode`
      // — le CODE était donc juste — mais il REMPLACE le message par « An
      // unexpected error occurred » et jette tout champ propre à la classe.
      //
      // Un compte verrouillé recevait ainsi `423` avec « Internal Server
      // Error » et SANS `lockedUntil` : la personne apprenait qu'on la
      // refusait, jamais quand elle pourrait revenir (#4138).
      //
      // > Un handler qui rend le bon CODE et le mauvais CORPS est plus
      // > trompeur qu'un handler qui échoue franchement : le code juste fait
      // > croire que la couche a compris l'erreur.
      //
      // La DÉCISION vit dans `typedErrorResponse`, une fonction pure : ce
      // handler-ci ne peut s'exercer qu'en montant un serveur, et le critère
      // demande un témoin par sous-classe.
      const typed = typedErrorResponse(error);
      if (typed) {
        const { statusCode: typeStatus, ...corpsType } = typed;
        return reply.code(typeStatus).send(corpsType);
      }

      // Gestion des erreurs de limite de fichiers multipart
      if (err && err.code === 'FST_FILES_LIMIT') {
        return reply.code(413).send({
          error: 'Too Many Files',
          message: `You can only upload a maximum of ${MAX_DIRECT_UPLOAD_FILES} files at once. Please reduce the number of files.`
        });
      }

      // Gestion des erreurs de taille de fichier
      if (err && err.code === 'FST_REQ_FILE_TOO_LARGE') {
        return reply.code(413).send({
          error: 'File Too Large',
          message: `File size exceeds the largest allowed upload size. Please reduce the file size.`
        });
      }

      // Gestion des erreurs de limite de parties (parts) multipart
      if (err && err.code === 'FST_PARTS_LIMIT') {
        return reply.code(413).send({
          error: 'Too Many Parts',
          message: `Too many parts in the multipart request. Please reduce the number of elements.`
        });
      }

      // Default error handling.
      //
      // Le texte de l'exception NE SORT PAS, pas même en développement (#24770).
      // `logger.error('Uncaught error in request handler')`, posé quelques
      // lignes plus haut, en garde le message, la pile et le nom : le
      // développeur les lit là, et l'échange `config.isDev` n'ajoutait rien
      // pour lui tout en faisant dépendre d'une variable d'environnement la
      // non-publication des chemins disque, des contraintes Prisma et des
      // phrases de bibliothèque. C'est le repli de TOUTE requête non
      // rattrapée : le site le plus exposé de la famille.
      const statusCode = (err && err.statusCode) || 500;
      return reply.code(statusCode).send({
        error: 'Internal Server Error',
        message: 'An unexpected error occurred'
      });
    });

    // CORS — la règle vit dans `config/cors-origins` (#4480), pas ici : la porte
    // WebSocket applique la MÊME, et deux littéraux jumeaux avaient divergé.
    // `exposedHeaders` : `ETag` n'est pas dans la safelist CORS — sans lui, le
    // 304 que `conditionalGetOnSend` (~200 endpoints GET) et `GET /sync`
    // posent est invisible à tout client web d'une autre origine, qui ne peut
    // alors jamais composer `If-None-Match` (#5015).
    await this.server.register(cors, {
      origin: fastifyCorsOrigin({
        onRejected: (origin) => logger.warn(`CORS rejected origin: "${origin}"`)
      }),
      credentials: true,
      methods: CORS_METHODS,
      exposedHeaders: CORS_EXPOSED_HEADERS
    });

    // #19280 — vidange de l'arrêt : 503 + CORS de la passerelle, santé unhealthy.
    registerShutdownDrain(this.server, this.shutdownDrain);

    // OpenAPI/Swagger documentation
    await this.server.register(swagger, {
      openapi: {
        openapi: '3.1.0',
        info: {
          title: 'Meeshy API',
          description: `
Meeshy Gateway API - Real-time multilingual messaging platform.

## Authentication
All endpoints require JWT authentication via Bearer token, unless otherwise specified.

## Rate Limits
- Global: 300 requests/minute per IP
- Authentication: 5 attempts/15 minutes

## API Versioning
All endpoints are prefixed with \`/api/v1\`. Breaking changes will be introduced in new versions.
          `,
          version: '1.0.0',
          contact: {
            name: 'Meeshy API Support',
            email: 'support@meeshy.me',
            url: 'https://meeshy.me'
          },
          license: {
            name: 'Proprietary',
            url: 'https://meeshy.me/terms'
          }
        },
        servers: [
          { url: 'https://gate.meeshy.me', description: 'Production' },
          { url: 'http://localhost:3000', description: 'Development' }
        ],
        tags: [
          { name: 'auth', description: 'Authentication and registration' },
          { name: 'users', description: 'User management' },
          { name: 'preferences', description: 'User preferences (key-value settings)' },
          { name: 'conversations', description: 'Conversation management' },
          { name: 'messages', description: 'Message operations' },
          { name: 'notifications', description: 'Notification management' },
          { name: 'calls', description: 'Video/voice calls' },
          { name: 'communities', description: 'Community management' },
          { name: 'friends', description: 'Friend requests and contacts' },
          { name: 'attachments', description: 'File uploads and downloads' },
          { name: 'translation', description: 'Translation services' },
          { name: 'categories', description: 'Conversation categories management' },
          { name: 'admin', description: 'Admin operations' },
          { name: 'admin-agent', description: 'Agent AI admin — configs, roles, archetypes, LLM, resets' }
        ],
        components: {
          securitySchemes: {
            bearerAuth: {
              type: 'http',
              scheme: 'bearer',
              bearerFormat: 'JWT',
              description: 'JWT token obtained from /api/v1/auth/login'
            },
            sessionToken: {
              type: 'apiKey',
              in: 'header',
              name: 'X-Session-Token',
              description: 'Session token for anonymous users'
            }
          }
        },
        security: [{ bearerAuth: [] }]
      }
    });

    await this.server.register(swaggerUi, {
      routePrefix: '/docs',
      uiConfig: {
        docExpansion: 'list',
        deepLinking: true,
        displayRequestDuration: true,
        filter: true,
        showExtensions: true,
        syntaxHighlight: {
          activate: true,
          theme: 'monokai'
        }
      },
      staticCSP: true,
      transformStaticCSP: (header) => header,
      // #4372 — l'OpenAPI publié écrit ses chemins comme les deux AUTRES
      // descriptions de la même API : sans barre finale. `@fastify/swagger`
      // émet la forme DÉCLARÉE, si bien qu'un module monté au préfixe
      // `/api/v1/me` déclarant sa route en `'/'` publiait `/api/v1/me/` —
      // quinze chemins dans ce cas, quand le manifeste (430) et le catalogue
      // client (416) n'en portent aucun. Le serveur sert les deux formes, donc
      // rien ne cassait ; mais toute comparaison entre l'OpenAPI et l'une des
      // deux autres sources rendait quinze faux négatifs.
      //
      // Ici, et pas dans les huit modules concernés : déclarer `''` au lieu de
      // `'/'` chez chacun marcherait, et laisserait le neuvième arriver. C'est
      // le seul point par lequel la spec atteint un consommateur — vérifié,
      // `fastify.swagger()` n'est appelée nulle part ailleurs.
      transformSpecification: (swaggerObject) => {
        const { spec, collisions } = canonicaliserCheminsOpenApi(swaggerObject as never);
        if (collisions.length > 0) {
          // Une collision n'est pas résolue en silence : la forme canonique
          // l'emporte, mais on DIT ce qui n'a pas pu être fusionné.
          logger.warn('OpenAPI : verbes en collision après canonisation des chemins', { collisions });
        }
        return spec as never;
      },
      transformSpecificationClone: true
    });

    logger.info('✅ Swagger UI configured at /docs');

    // JWT authentication
    await this.server.register(jwt, {
      secret: config.jwtSecret
    });

    // SÉCURITÉ P1.1: Rate limiting global (300 requêtes/min par IP)
    await registerGlobalRateLimiter(this.server);
    logger.info('✅ Global rate limiter configured (300 req/min per IP)');

    // Wave 1 Task 3.5 — clientMutationId middleware (cmid validation +
    // request decoration). MUST be registered before any route reads
    // `request.clientMutationId`.
    registerClientMutationIdHook(this.server);
    logger.info('✅ clientMutationId hook registered');

    // Plan B — Device locale 4e priorité Prisme Linguistique.
    // Registered as `preHandler` (not `onRequest`) because the auth layer
    // attaches `request.user` via per-route `preValidation` which fires
    // after `onRequest`. By the time `preHandler` runs, authenticated
    // routes already carry `request.user`; public routes simply no-op.
    this.server.addHook('preHandler', createDeviceLocaleMiddleware(this.prisma));
    logger.info('✅ deviceLocale hook registered (X-Device-Locale → User.deviceLocale)');

    // Guideline 5 (MIIT) CallKit-in-China compliance — continuous device
    // country signal (registrationCountry is only captured once at signup).
    // CallEventsHandler reads User.deviceCountry to route incoming-call
    // pushes away from the PushKit/CallKit 'voip' token type in China.
    this.server.addHook('preHandler', createDeviceCountryMiddleware(this.prisma));
    logger.info('✅ deviceCountry hook registered (X-Meeshy-Country → User.deviceCountry)');

    // Wave 1 Task 3.4 — expose MutationLogService on fastify so routes
    // can wrap their writes in `recordOrReturn(...)` for idempotency.
    const mutationLogService = new MutationLogService(this.prisma);
    this.server.decorate('mutationLogService', mutationLogService);
    logger.info('✅ MutationLogService registered');

    // Client identification logging — version, plateforme, modèle, système,
    // langue, fuseau. Jamais le lieu DÉCLARÉ par le client (audit #9608, P5).
    this.server.addHook('onRequest', (request, _reply, done) => {
      const client = clientLogContext(request.headers);
      if (Object.keys(client).length > 0) {
        // FastifyRequest.log is readonly in TS types but mutable at runtime
        (request as unknown as { log: FastifyRequest['log'] }).log = request.log.child({ client });
      }
      done();
    });
    logger.info('✅ Client identification hook registered');

    // Request timing — log slow requests (>2s); the address is redacted when
    // it is a reader-signed file address (#9600, audit L1-B).
    registerRequestTimingHooks(this.server, { logger });
    logger.info('✅ Request timing hook registered');

    // Compteur d'acces par route et par version cliente (#4275). Quatre issues
    // — #4178, #4181, #4182, #4184 — font d'un compteur a ZERO le critere de
    // retrait d'une adresse depreciee et INTERDISENT de le prouver par revue de
    // code client : sans cette ligne, elles restent inatteignables par
    // construction.
    //
    // Deux contraintes de POSE, et non une seule. Appel DIRECT sur la racine,
    // jamais `register` : un hook pose dans un contexte encapsule ne verrait
    // aucune des routes de production, et le compteur rendrait un tapis de
    // zeros credible. Et arme sur `onResponse`, ou le routage est DEJA resolu :
    // c'est ce qui fait rendre a `routeOptions.url` le GABARIT, jamais l'URL
    // concrete — sans quoi un identifiant d'utilisateur entrerait dans la cle
    // d'agregat au premier appel d'une route parametree.
    //
    // Cout mesure : 0,32 a 0,65 us par requete, aucune E/S, aucune promesse.
    registerRouteUsageHook(this.server);
    logger.info('✅ Route usage counter hook registered');

    // Socket.IO will be configured after server initialization
    // No need to register a plugin as Socket.IO attaches directly to the HTTP server

    // Decorators for dependency injection
    this.server.decorate('prisma', this.prisma);
    this.server.decorate('redis', getCacheStore().getNativeClient());
    this.server.decorate('translationService', this.translationService);
    this.server.decorate('mentionService', this.mentionService);
    this.server.decorate('socketIOHandler', this.socketIOHandler);
    this.server.decorate('jobMappingCache', this.jobMappingCache);
    // Lu par la supervision d'administration (routes/admin/monitoring.ts) : sans elle, la carte « Présence » restait vide.
    this.server.decorate('statusService', this.statusService);
    this.server.decorate('authenticate', this.createAuthMiddleware());

    logger.info('✓ Middleware configured successfully');
  }

  private createAuthMiddleware() {
    return createUnifiedAuthMiddleware(this.prisma, {
      requireAuth: true,
      allowAnonymous: false,
      statusService: this.statusService // NOUVEAU: Injecter StatusService
    });
  }

  // --------------------------------------------------------------------------
  // SOCKET.IO SETUP
  // --------------------------------------------------------------------------

  private async setupSocketIO(): Promise<void> {
    logger.info('Configuring Socket.IO...');

    try {
      // Socket.IO sera configuré directement avec le serveur HTTP
      await this.socketIOHandler.setupSocketIO(this.server);
      logger.info('[GWY] ✅ Socket.IO configured with MeeshySocketIOHandler');

      // Expose NotificationService from SocketIOManager for use in routes
      const manager = this.socketIOHandler.getManager();
      if (manager) {
        manager.setDeliveryQueue(this.deliveryQueue);
        logger.info('[GWY] ✅ RedisDeliveryQueue injected into SocketIOManager');

        // Share the Socket.IO layer's CallService with REST call routes so
        // both observe the same in-memory ringingTimeouts/heartbeats maps
        // (previously routes/calls.ts constructed its own, disconnected
        // instance — a call initiated via REST never had its ringing timeout
        // registered on the instance CallCleanupService/CallEventsHandler read).
        this.server.decorate('callService', manager.getCallService());
        logger.info('[GWY] ✅ CallService shared with REST routes');

        const notificationService = manager.getNotificationService();
        this.server.decorate('notificationService', notificationService);
        logger.info('[GWY] ✅ NotificationService exposed for routes');

        const socialEventsHandler = manager.getSocialEventsHandler();
        this.server.decorate('socialEvents', socialEventsHandler);
        logger.info('[GWY] ✅ SocialEventsHandler exposed for routes');

        // Câbler le callback de broadcast sur le StatusService REST
        // Permet aux requêtes REST de marquer un utilisateur en ligne et broadcaster
        this.statusService.setPresenceCallback(manager.getPresenceBroadcastCallback());
        logger.info('[GWY] ✅ StatusService presence callback wired to SocketIO broadcast');

        // Exposer la source de vérité runtime de présence aux routes REST.
        // Utilisé par GET /conversations pour overrider isOnline (potentiellement
        // obsolète en DB) et par GET /users/presence pour le snapshot à la demande.
        this.server.decorate('presenceChecker', {
          isOnline: (id: string) => manager.isPresenceOnline(id),
          bulk: (ids: readonly string[]) => manager.getPresenceForIds(ids),
          listOnlineAmong: (ids: readonly string[]) => manager.listOnlineAmong(ids)
        });
        logger.info('[GWY] ✅ Presence runtime checker exposed for REST routes');
      }
    } catch (error) {
      logger.error('[GWY] ❌ Failed to setup Socket.IO:', error);
      throw error;
    }
  }

  // --------------------------------------------------------------------------
  // HELPER METHODS
  // --------------------------------------------------------------------------

  // --------------------------------------------------------------------------
  // REST API ROUTES
  // --------------------------------------------------------------------------

  private async setupRoutes(): Promise<void> {
    // Corps déplacé dans `registerAllRoutes` (module-level, exportée) pour que
    // le test de garde des routes (`__tests__/security/route-auth-coverage.test.ts`)
    // puisse assembler le même graphe de routes sans instancier tout MeeshyServer.
    await registerAllRoutes(this.server, {
      prisma: this.prisma,
      translationService: this.translationService,
      messagingService: this.messagingService,
      mentionService: this.mentionService,
      orphanMediaCleanup: this.orphanMediaCleanup,
    });
  }

  // --------------------------------------------------------------------------
  // SERVER LIFECYCLE
  // --------------------------------------------------------------------------

  private async initializeServices(): Promise<void> {
    logger.info('Initializing external services...');
    warnPushConfiguration(logger); // #17249

    // Test database connection
    try {
      logger.info('🔍 Testing database connection...');
      // Test connection with a simple query instead
      await this.prisma.user.findFirst();
      logger.info(`✓ Database connected successfully`);

      // Séquence de démarrage de la base — SSOT `bootstrapDatabase`, qui tient
      // ensemble ce qui est un invariant de CHAQUE boot (index, comptes semés)
      // et ce qui est un ensemencement (derrière `shouldInitialize()`, porte
      // qui ne s'ouvre que sur une base VIDE).
      await bootstrapDatabase(new InitService(this.prisma), logger);

    } catch (error) {
      logger.error('✗ Database connection failed:', error);
      logger.info('⚠️ Continuing without database initialization (development mode)');
      logger.info('💡 To fix database issues:');
      logger.info('   1. Check MongoDB credentials in .env file');
      logger.info('   2. Ensure MongoDB is running and accessible');
      logger.info('   3. Verify network connectivity to database');
      // Don't throw error in development mode - continue without database
    }

    // Initialize translation service
    try {
      await this.translationService.initialize();
      startTranslatorForget({ zmq: this.translationService.getZmqClient(), redis: getCacheStore().getNativeClient() as never }); // #13102
      startAtRestFileSweep(this.prisma); // #13100
      startBioTranslation(this.server, this.prisma); // #19395 — l'écouteur de la bio traduite
      startFriendRequestMessageTranslation(this.server, this.prisma); // #19361 — l'écouteur du mot d'une demande, avant tout retour
      const isHealthy = await this.translationService.healthCheck();
      if (isHealthy) {
        logger.info('✓ Translation service initialized successfully');
      } else {
        throw new Error('Translation service health check failed');
      }
    } catch (error) {
      logger.error('✗ Translation service initialization failed:', error);
      if (config.isDev) {
        logger.info('🔧 Development mode: Continuing without translation service');
      } else {
        throw new Error('Translation service initialization failed');
      }
    }

    // Initialize agent ZMQ client (optional — only when AGENT_HOST is set)
    const agentHost = process.env.AGENT_HOST;
    if (agentHost) {
      // #10242 — sans secret interne, aucun appel HTTP ne part vers l'agent (fermé) : on le dit UNE fois, fort.
      if (!agentInternalTokenConfigured()) {
        // #10288 — le canal ZMQ est signé par ce même secret : sans lui, l'agent rejetterait tout.
        logger.error('❌ AGENT_HOST is set but AGENT_INTERNAL_TOKEN is missing or shorter than 32 characters — every HTTP call and ZMQ event to the agent is refused');
      } else try {
        this.agentClient = new ZmqAgentClient(agentHost, 5560, 5561);
        await this.agentClient.initialize();
        logger.info(`✓ Agent ZMQ client initialized (${agentHost}:5560/5561)`);
      } catch (error) {
        logger.warn('⚠️ Agent ZMQ client init failed, continuing without agent:', error);
        this.agentClient = null;
      }
    } else {
      logger.info('ℹ️ AGENT_HOST not set — agent service disabled');
    }
  }

  private displayStartupBanner(): void {
    const useHttps = process.env.USE_HTTPS === 'true';
    const localIp = process.env.LOCAL_IP || '192.168.1.39';
    const domain = process.env.DOMAIN || 'localhost';
    const protocol = useHttps ? 'https' : 'http';
    const wsProtocol = useHttps ? 'wss' : 'ws';


    if (useHttps) {
      logger.info(`🔒 Gateway running in HTTPS mode`);
      logger.info(`📱 Network access: ${protocol}://${localIp}:${config.port}`);
      if (domain !== 'localhost') {
        logger.info(`🌐 Custom domain: ${protocol}://${domain}:${config.port}`);
        logger.info(`🔌 WebSocket: ${wsProtocol}://localhost:${config.port}`);
      }else{
        logger.info(`🌐 Local access only (no custom domain configured)`);
        logger.info(`🔌 WebSocket: ${wsProtocol}://gate.${domain}:${config.port}`);
      }

    }
  }


  public async start(): Promise<void> {
    try {
      logger.info('🚀 Starting Meeshy Translation Gateway...');

      // Display configuration
      logger.info('Configuration loaded:', {
        environment: config.nodeEnv,
        port: config.port,
        translationPort: parseInt(process.env.ZMQ_TRANSLATOR_PORT || '5558'),
        development: config.isDev
      });

      // Initialize services
      await this.initializeServices();

      // Setup server components
      await this.setupMiddleware();
      await this.setupSocketIO();
      await this.setupRoutes();

      // Wire agent client to Socket.IO manager (fire-and-forget listener)
      if (this.agentClient) {
        const manager = this.socketIOHandler.getManager();
        if (manager) {
          manager.setAgentClient(this.agentClient);
          this.agentClient.onResponse(async (response) => {
            await manager.handleAgentResponse(response as Parameters<typeof manager.handleAgentResponse>[0]);
          });
          this.agentClient.onReaction(async (reaction) => {
            await manager.handleAgentReaction(reaction as Parameters<typeof manager.handleAgentReaction>[0]);
          });
          this.agentClient.startListening().catch((err) => {
            logger.error('[GWY] Agent ZMQ listener error:', err);
          });
          logger.info('✓ Agent ZMQ listener started');
        }
      }

      // Start the server
      await this.server.listen({
        port: config.port,
        host: '0.0.0.0'
      });

      // Display success banner
      this.displayStartupBanner();
      logger.info('🎉 Server started successfully and ready to accept connections');

      // Start automatic call cleanup service
      // Attach the Socket.IO server FIRST so that force-end events emit
      // `call:ended` to the affected clients — otherwise the cleanup just
      // updates the DB and the caller stays in `.ringing` forever.
      const cleanupManager = this.socketIOHandler.getManager();
      if (cleanupManager) {
        this.callCleanupService.attachSocketServer(cleanupManager.getIO());
        // RC-4 — share the socket layer's CallService so the heartbeat-GC
        // tier (spec section 2.6) observes real in-memory heartbeat state
        // instead of staying permanently unwired.
        this.callCleanupService.setCallService(cleanupManager.getCallService());
        // P3 — GC-forced call ends (stale ringing/connecting/active) now post
        // the same call-summary system message as every other terminal path.
        const callEventsHandler = cleanupManager.getCallEventsHandler();
        this.callCleanupService.setPostSummaryCallback(
          (callId) => callEventsHandler.postCallSummaryForTerminatedCall(callId)
        );
        // Live-call message — initiateCall's OWN GC sweeps (phantom stale
        // participations, zombie active call) end calls with garbageCollected
        // without any summary hook: an already-posted live "en cours" message
        // would stay frozen forever. Same conversion path as the GC tiers.
        cleanupManager.getCallService().setReapedCallCallback(
          (callId) => callEventsHandler.postCallSummaryForTerminatedCall(callId)
        );
        // Parité socket (2026-07-12) — les routes REST end/leave n'ont pas d'`io`
        // et ne diffusaient jamais `call:ended` au pair (qui restait « en appel »
        // jusqu'au GC ~120s). Elles délèguent le fanout ici, même audience
        // dédupliquée que les handlers socket call:end/call:leave.
        cleanupManager.getCallService().setCallEndedBroadcaster(
          (callId, conversationId, endedEvent) =>
            callEventsHandler.broadcastCallEndedForTerminatedCall(
              cleanupManager.getIO(), callId, conversationId, endedEvent
            )
        );
        // Sibling of the callEndedBroadcaster wiring above — the REST
        // leave/kick route (`DELETE /calls/:id/participants/:pid`) never
        // broadcast `call:participant-left` at all (only the socket
        // `call:leave` handler did), leaving a departed/kicked group-call
        // member visible in every other participant's roster/video grid
        // until the ~120s GC sweep.
        // #7545 — la liste de conversations apprend l'appel en cours : sa
        // réservation, chaque arrivée et chaque départ, et sa fin, relus
        // depuis `Conversation.activeCallId` par UNE unité de diffusion.
        // `updatedBy` : l'initiateur de l'appel — un départ ou une fin par GC
        // n'a pas d'autre auteur, et le contrat exige un `User.id`.
        cleanupManager.getCallService().setActiveCallChangedListener((conversationId, callId) => {
          void this.prisma.callSession
            .findUnique({ where: { id: callId }, select: { initiatorId: true } })
            .then((call) =>
              call
                ? emitConversationActivityUpdate(this.prisma, cleanupManager.getIO(), {
                    conversationId,
                    updatedByUserId: call.initiatorId,
                    call: true,
                    onError: (error) => logger.warn('conversation:updated activeCall failed', { conversationId, error }),
                  })
                : undefined
            )
            .catch((error: unknown) => logger.warn('conversation:updated activeCall rejected', { conversationId, error }));
        });
        cleanupManager.getCallService().setParticipantLeftBroadcaster(
          (_callId, event) =>
            callEventsHandler.broadcastParticipantLeftForRest(cleanupManager.getIO(), event)
        );
        // #23568 — jumeau EXACT de la ligne `setMissedCallNotificationCallback`
        // de CallCleanupService, plus bas, et pour la même raison : les
        // écrivains terminaux non-socket n'avaient aucun pont vers la
        // notification « appel manqué ». Mesuré :
        // `grep -rln handleMissedCall services/gateway/src/routes` ne rendait
        // RIEN, donc une fin d'appel par REST écrivant `missed` ne prévenait
        // personne — le téléphone de l'appelé cessait de sonner (la poussée
        // d'annulation, elle, passait déjà par `broadcastCallEndedForTerminatedCall`)
        // sans qu'il apprenne jamais qu'on l'avait appelé.
        // `createMissedCallNotifications` et NON `handleMissedCall` : l'écriture
        // terminale `missed` a déjà eu lieu, donc rejouer `markCallAsMissed`
        // serait redondant. La dédup par `callId` de `missedCallNotifiedAt`
        // (TTL 10 min) interdit la double notification quand le client émet
        // aussi l'événement socket.
        cleanupManager.getCallService().setMissedCallNotifier(
          (callId) => callEventsHandler.createMissedCallNotifications(callId)
        );
        // Bug fix (2026-08-01) — initiateCall's own GC sweeps (phantom stale
        // participations, zombie active call) write `CallParticipant.leftAt`
        // exactly like every path above, but had no bridge to
        // CallEventsHandler's `call:signal` session cache: without this, a
        // `call:signal` for that callId could still relay SDP/ICE for up to
        // the cache's 2s TTL after the DB already marked the participant gone.
        cleanupManager.getCallService().setSignalCacheInvalidationCallback(
          (callId) => callEventsHandler.invalidateSignalSession(callId)
        );
        // Sibling-drift fix (2026-07-05) — GC-ended calls (the 4th terminal
        // path) also release their qualityDegradedStreaks entries, matching
        // the three paths CallEventsHandler already hooks into itself.
        this.callCleanupService.setQualityStreakCleanupCallback(
          (callId) => callEventsHandler.clearQualityDegradedStreaks(callId)
        );
        // Same bridge as CallService's sweeps above, for GC's own forceEndCall.
        this.callCleanupService.setSignalCacheInvalidationCallback(
          (callId) => callEventsHandler.invalidateSignalSession(callId)
        );
        // Phantom-ringing safety net — a callee whose VoIP push was
        // delivered but whose socket never joined the call room needs the
        // same `call_cancel` background push every other missed-call path
        // sends, or GC tier 1 (ringing timer never fired) leaves their
        // CallKit screen ringing until its own client-side timeout.
        this.callCleanupService.setMissedCallCancelPushCallback(
          (callId, conversationId, duration) =>
            callEventsHandler.sendMissedCallCancellationPushForTerminatedCall(callId, conversationId, duration)
        );
        // Sibling-drift fix (2026-07-07) — GC tier 1 (initiated/ringing > 120s
        // → missed) now also creates the persisted missed-call notification
        // for unresponded participants, matching the in-process ringing-
        // timeout path (`handleMissedCall`). Calls `createMissedCallNotifications`
        // directly, NOT `handleMissedCall` — GC's own transaction already
        // performed the terminal `missed` write, so re-running
        // `markCallAsMissed` here would be redundant.
        this.callCleanupService.setMissedCallNotificationCallback(
          (callId) => callEventsHandler.createMissedCallNotifications(callId)
        );
        // CALL-RESILIENCE (item H) — re-arm the in-process ringing timers a
        // crash/restart wiped, so pre-answer calls interrupted by the restart
        // resolve to `missed` (with their push notification) on the nominal
        // ringing budget instead of ringing until the GC tier.
        // `.catch` OBLIGATOIRE sur une promesse détachée (leçon 230) : le
        // `try/catch` de ce bloc n'attrape qu'un `throw` synchrone, et un rejet
        // sans écouteur termine le process sous le `--unhandled-rejections=throw`
        // par défaut de Node 22 — le démarrage de la passerelle emporté par une
        // ré-hydratation d'appels dont tout le contrat est d'être best-effort.
        void callEventsHandler
          .rehydrateActiveCalls(cleanupManager.getIO())
          .catch((error: unknown) => logger.warn('[GWY] rehydrateActiveCalls failed', { error }));
      } else {
        logger.warn('[GWY] CallCleanupService starting without Socket.IO server — clients will not receive force-end broadcasts');
      }
      this.callCleanupService.start();
      logger.info('✓ Call cleanup service started');

      // Start background jobs (token cleanup, account unlock, notification digest)
      this.backgroundJobs.startAll();

      // Start tus cleanup cron (hourly, removes uploads older than 24h)
      this.tusCleanup.start();
      logger.info('✓ TUS cleanup service started');

      // Start expired-stories cron (hourly): soft-delete past expiresAt,
      // hard-delete past the retention grace window.
      this.expiredStoriesCleanup.start();
      logger.info('✓ Expired stories cleanup service started');

      // Sonde de DÉRIVE DE TYPAGE (#4243) : une passe au démarrage, puis toutes
      // les 12 h. MongoDB n'impose aucun type et le schéma Prisma ne décrit
      // qu'une INTENTION — une écriture passée hors Prisma a posé un NOMBRE dans
      // `User.phoneNumber`, et comme Prisma relit la ligne après CHAQUE écriture,
      // ce compte ne pouvait plus rien écrire sur lui-même : ni présence, ni
      // `lastLoginIp`, ni compteur d'échecs d'authentification, ni profil. Rien
      // ne le signalait — le défaut n'est sorti qu'en cassant le rattrapage de
      // #4159, des mois après l'écriture fautive.
      //
      // PAS derrière une garde de premier boot : le dépôt a déjà payé ce piège
      // avec `ensurePostGeoIndex`, restée sous `shouldInitialize()` donc jamais
      // exécutée en production jusqu'à ce que `/posts/nearby` rende 500. Un
      // contrôle RÉTROACTIF sur une base qui contient déjà des données est par
      // définition incompatible avec une porte « base vide ».
      this.sondeDeTypage = demarrerSondeDeTypage(this.prisma);
      logger.info('✓ Schema drift probe started');

      // Start expired-messages sweep (per-minute): erase content + ciphertext
      // of self-destructing messages whose expiresAt has lapsed.
      this.expiredMessagesCleanup.start();
      this.messageLifetimeJobs.start();
      logger.info('✓ Expired messages cleanup service started');

      // Start per-recipient ephemeral expiry sweep (per-minute): drops the
      // bubble and the banners of the ONE recipient whose D(u) has lapsed.
      this.ephemeralRecipientExpiry.start();
      logger.info('✓ Ephemeral recipient expiry service started');

      // Start expired-share-links sweep (hourly): revokes guests of a share
      // link once its expiresAt has lapsed, and marks the link inactive.
      this.expiredShareLinksCleanup.start();
      logger.info('✓ Expired share links cleanup service started');

      // Start orphan-media cleanup worker (5-min sweep, deletes files
      // referenced in OrphanMediaCleanup whose cleanupAfter has passed).
      this.orphanMediaCleanup.start();
      logger.info('✓ Orphan media cleanup service started');

    } catch (error) {
      logger.error('❌ Failed to start server: ', error);
      process.exit(1);
    }
  }

  private readonly shutdownDrain = createShutdownDrain();

  public async stop(): Promise<void> {
    await runTwoPhaseShutdown({
      drain: this.shutdownDrain,
      drainMs: resolveDrainMs(process.env),
      sleep: (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
      close: () => this.closeServices(),
    });
  }

  private async closeServices(): Promise<void> {
    logger.info('🛑 Shutting down server...');

    try {
      // Appels en mode arrêt, puis sockets fermées : les clients rejoignent
      // aussitôt la nouvelle instance (#8297).
      await this.socketIOHandler.close();

      // Stop call cleanup service
      if (this.callCleanupService) {
        this.callCleanupService.stop();
        logger.info('✓ Call cleanup service stopped');
      }

      // Stop background jobs
      if (this.backgroundJobs) {
        this.backgroundJobs.stopAll();
        logger.info('✓ Background jobs stopped');
      }

      // Stop tus cleanup cron
      if (this.tusCleanup) {
        this.tusCleanup.stop();
        logger.info('✓ TUS cleanup service stopped');
      }

      // Stop expired-stories cleanup cron
      this.expiredStoriesCleanup?.stop();
      logger.info('✓ Expired stories cleanup service stopped');

      // Stop schema drift probe (#4243)
      if (this.sondeDeTypage) {
        this.sondeDeTypage.arreter();
        logger.info('✓ Schema drift probe stopped');
      }

      // Stop expired-messages sweep
      this.messageLifetimeJobs?.stop();
      this.expiredMessagesCleanup?.stop();
      logger.info('✓ Expired messages cleanup service stopped');

      // Stop per-recipient ephemeral expiry sweep
      if (this.ephemeralRecipientExpiry) {
        this.ephemeralRecipientExpiry.stop();
        logger.info('✓ Ephemeral recipient expiry service stopped');
      }

      // Stop expired-share-links sweep
      if (this.expiredShareLinksCleanup) {
        this.expiredShareLinksCleanup.stop();
        logger.info('✓ Expired share links cleanup service stopped');
      }

      // Stop orphan-media cleanup worker
      if (this.orphanMediaCleanup) {
        this.orphanMediaCleanup.stop();
        logger.info('✓ Orphan media cleanup service stopped');
      }

      // SECURITY: Clear all cryptographic material from memory
      try {
        await shutdownEncryptionService();
        logger.info('✓ Encryption service shutdown (sensitive data cleared)');
      } catch (encError) {
        logger.warn('⚠️ Encryption service shutdown error:', encError);
      }

      if (this.agentClient) {
        await this.agentClient.close();
        logger.info('✓ Agent ZMQ client closed');
      }

      if (this.translationService) {
        await this.translationService.close();
        logger.info('✓ Translation service connection closed');
      }

      await this.server.close();
      logger.info('✓ HTTP server closed');

      await this.prisma.$disconnect();
      logger.info('✓ Database connection closed');

      logger.info('✅ Server shutdown completed successfully');
    } catch (error) {
      logger.error('❌ Error during shutdown:', error);
      throw error;
    }
  }
}

// ============================================================================
// APPLICATION BOOTSTRAP
// ============================================================================

const meeshyServer = new MeeshyServer();

// Graceful shutdown handlers
process.on('SIGTERM', async () => {
  logger.info('Received SIGTERM signal');
  try {
    await meeshyServer.stop();
    process.exit(0);
  } catch (error) {
    logger.error('Error during SIGTERM shutdown:', error);
    process.exit(1);
  }
});

process.on('SIGINT', async () => {
  logger.info('Received SIGINT signal (Ctrl+C)');
  try {
    await meeshyServer.stop();
    process.exit(0);
  } catch (error) {
    logger.error('Error during SIGINT shutdown:', error);
    process.exit(1);
  }
});

process.on('uncaughtException', (error) => {
  logger.error('❌ UNCAUGHT EXCEPTION - See logs/gateway-crashes.log for details');
  writeCrashLog('UNCAUGHT EXCEPTION', error);
  process.exit(1);
});

process.on('unhandledRejection', (reason, promise) => {
  logger.error('❌ UNHANDLED REJECTION - See logs/gateway-crashes.log for details');
  writeCrashLog('UNHANDLED REJECTION', reason, promise);
  // Ne pas quitter immédiatement pour permettre de voir plus d'erreurs
  // process.exit(1);
});

// Start the server
meeshyServer.start().catch((error) => {
  logger.error('Failed to start application:', error);
  process.exit(1);
});
