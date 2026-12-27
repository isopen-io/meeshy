/**
 * Background Jobs Manager
 * Central management for all background jobs
 */

import { PrismaClient } from '@meeshy/shared/prisma/client';
import { CleanupExpiredTokens } from './cleanup-expired-tokens';
import { UnlockAccountsJob } from './unlock-accounts';
import { NotificationDigestJob } from './notification-digest';
import { DeliveryQueueCleanupJob } from './delivery-queue-cleanup';
import { MutationLogCleanupJob } from './mutation-log-cleanup';
import { BanExpirySweepJob } from './ban-expiry-sweep';
import { sweepExpiredSessions } from './session-expiry-sweep';
import { retentionPurgeArmed, sweepRetention } from './retention-sweep';
import { OBSOLETE_PURGE_EVERY_MS, obsoletePurgeArmed, purgeObsoleteConversations } from './obsolete-conversation-purge';
import { PUSH_TOKEN_PURGE_EVERY_MS, purgeInactivePushTokens, pushTokenPurgeArmed } from './push-token-purge';
import { AttachmentService } from '../services/attachments/AttachmentService';
import { resumeForgottenExchanges } from '../services/official-agent/forgetExchange';
import { GameLeagueJob } from './game-league';
import { GameNightlyJob } from './game-nightly';
import { GameMissionWindowJob } from './game-mission-window';
import { GameFlameEveningJob } from './game-flame-evening';
import { GamePhotoMomentsJob } from './game-photo-moments';
import { BackupStatusCheckJob } from './backup-status-check';
import { processMediaMirrorFollowJob } from './media-mirror-follow';
import { RelationWeeklyJob } from './relation-weekly';
import { KernelEraseResumeJob } from './kernel-erase-resume';
import { KernelSweepJob } from './kernel-sweep';
import { BROADCAST_SWEEP_EVERY_MS } from './broadcast-lifecycle';
import { resumeInterruptedBroadcasts } from './broadcast-resume';
import { allowBroadcasts, stopBroadcasts } from './broadcast-running';
import { announceDueAchievements } from '../services/achievements/AchievementAnnounce';
import { getSharedNotificationService } from '../services/notifications/notification-service-registry';
import { kernelNotices } from '../services/kernel/kernel-effects';
import type { RelationIo } from '../socketio/relationEvents';
import { createE2EEEnvelopeRelay } from '../services/e2ee/E2EEEnvelopeRelay';
import { sweepDevicesOfEndedSessions } from '../services/e2ee/device-retirement';
import { deviceTrustRuntime } from '../services/e2ee/device-trust-runtime';
import { purgeExpiredExternalPeers } from '../services/external-conversation/peer-retention';
import { externalConversationsEnabled } from '../services/external-conversation/external-conversation-flag';
import { bloodLocationSwitchedOn } from '../services/bloodLocation/bloodLocationFlag';
import { purgeExpiredBloodProximityNotices } from '../services/bloodLocation/bloodProximityRetraction';
import { EmailService } from '../services/EmailService';
import { RedisDeliveryQueue } from '../services/RedisDeliveryQueue';
import { MagicLinkService } from '../services/MagicLinkService';
import { getCacheStore } from '../services/CacheStore';
import { cleanGeoCache, warmGeoIpDatabase } from '../services/GeoIPService';
import { BanService } from '../services/admin/ban.service';
import { UserAuditService } from '../services/admin/user-audit.service';
import { UserManagementService } from '../services/admin/user-management.service';
import { enhancedLogger } from '../utils/logger-enhanced.js';
import { guardedInterval } from '../utils/guarded-timer.js';
import { oneAtATime } from '../utils/one-at-a-time.js';

const logger = enhancedLogger.child({ module: 'BackgroundJobs' });

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

type Job = { start(): void; stop(): void };

type Sweep = {
  readonly name: string;
  readonly everyMs: number;
  /** Une première passe au démarrage, sans attendre l'intervalle. */
  readonly atStart: boolean;
  readonly run: () => unknown;
};

const errorName = (error: unknown): string => (error instanceof Error ? error.name : 'unknown');

/**
 * Ce qui tourne en fond : des tâches à horaire (`jobs`, démarrées et arrêtées
 * ensemble) et des balayages d'une seule requête (`sweeps`). Un ajout se fait
 * dans l'une des deux listes, qui porte aussi son arrêt (#26468).
 */
export class BackgroundJobsManager {
  private readonly jobs: readonly Job[];
  private timers: readonly NodeJS.Timeout[] = [];
  private isRunning = false;

  constructor(
    private readonly prismaClient: PrismaClient,
    private readonly emailService: EmailService,
    deliveryQueue?: RedisDeliveryQueue,
    options: { readonly resolveIO?: () => RelationIo | undefined } = {},
  ) {
    const prisma = prismaClient;
    // Reuse the existing passwordless-login mechanism for the digest CTA
    // (single source of truth — no duplicate token model/service).
    const magicLinkService = new MagicLinkService(prisma, getCacheStore());
    // Le balayage ne réactive jamais que via `updateStatus` — aucun besoin de
    // `revokeSessions` (seule la désactivation en dépend, cf. `userAdminRoutes`).
    const banService = new BanService(prisma, new UserManagementService(prisma));
    this.jobs = [
      new CleanupExpiredTokens(prisma),
      new UnlockAccountsJob(prisma),
      new NotificationDigestJob(prisma, emailService, magicLinkService),
      new DeliveryQueueCleanupJob(deliveryQueue),
      new MutationLogCleanupJob(prisma),
      new BanExpirySweepJob(banService, new UserAuditService(prisma)),
      new GameLeagueJob(prisma),
      new GameNightlyJob(prisma),
      new GameMissionWindowJob(prisma),
      new GameFlameEveningJob(prisma),
      // Les étapes franchies app fermée (#10175) : éteint tant que GAME_PHOTO_PUSH ne vaut pas « on ».
      new GamePhotoMomentsJob(prisma),
      // Le contrôle de la sauvegarde nocturne, chaque jour à 5 h heure de Paris (#9668).
      new BackupStatusCheckJob({ prisma, emailService }),
      // Le miroir continu des médias vers le seau S3 (#11267) : éteint sans MEDIA_S3_MIRROR_FOLLOW=on.
      processMediaMirrorFollowJob(prisma, logger),
      new RelationWeeklyJob(prisma, { resolveIO: options.resolveIO }),
      // Finit les effacements du Kernel qu'un arrêt a interrompus (#26093).
      new KernelEraseResumeJob(prisma, { notices: kernelNotices(prisma, emailService) }),
      new KernelSweepJob(prisma),
    ];
  }

  startAll(): void {
    if (this.isRunning) {
      logger.warn('Jobs already running');
      return;
    }

    logger.info('Starting all background jobs');
    allowBroadcasts();
    this.jobs.forEach((job) => job.start());
    this.loadGeoIp();
    this.timers = [...this.sessionSweeps(), ...this.expirySweeps(), ...this.purges()].map((sweep) => this.arm(sweep));
    this.isRunning = true;
    logger.info('All background jobs started successfully');
  }

  /** Un arrêt qui échoue n'en empêche aucun autre. La promesse attend les diffusions, qui finissent le destinataire en cours. */
  stopAll(): Promise<void> {
    if (!this.isRunning) {
      logger.warn('Jobs not running');
      return Promise.resolve();
    }

    logger.info('Stopping all background jobs');
    this.timers.forEach((timer) => clearInterval(timer));
    this.timers = [];
    this.isRunning = false;
    this.jobs.forEach((job) => {
      try {
        job.stop();
      } catch (error) {
        logger.error(`${job.constructor.name} did not stop properly`, error);
      }
    });
    logger.info('All background jobs stopped successfully');
    return stopBroadcasts();
  }

  /** Une passe plus longue que son intervalle n'en laisse pas partir une seconde. */
  private arm({ name, everyMs, atStart, run }: Sweep): NodeJS.Timeout {
    const pass = oneAtATime({ name, run, logger });
    if (atStart) pass();
    const timer = guardedInterval({ name, everyMs, logger, run: pass });
    timer.unref();
    return timer;
  }

  /**
   * LA BASE GÉOIP LOCALE SE CHARGE AU DÉMARRAGE (#9609), et son ABSENCE se dit
   * en ERREUR : sans elle, le pays de chaque connexion est inconnu et le critère
   * « pays » de l'alerte de nouvelle connexion s'éteint. L'état est aussi servi
   * par `/health` (`services.geoip`).
   */
  private loadGeoIp(): void {
    warmGeoIpDatabase()
      .then((status) => {
        if (status === 'loaded') logger.info('GeoIP database ready (DB-IP Lite, local)');
        else logger.error(`GeoIP database ${status} — country and city of sessions stay unknown; mount the DB-IP Lite file (GEOIP_DATABASE_PATH)`);
      })
      .catch((err) => logger.error('GeoIP database warm-up failed', err));
  }

  private sessionSweeps(): readonly Sweep[] {
    const prisma = this.prismaClient;
    return [
      {
        // Une session dont l'échéance est passée cesse de se déclarer valide. Sans
        // ce balayage, `isValid` ment à tout ce qui le lit — 140 lignes le faisaient
        // en production, dont depuis mars (#5712).
        // #12543 — puis l'appareil chiffré de toute session finie est retiré : le
        // filet des chemins qui ne l'ont pas fait eux-mêmes (expiration, clôture).
        name: 'session-sweep',
        everyMs: 6 * HOUR_MS,
        atStart: true,
        run: () => sweepExpiredSessions(prisma)
          .then((n) => { if (n > 0) logger.info(`${n} expired session(s) invalidated`); })
          .catch((err) => logger.error('Session expiry sweep failed', err))
          .then(() => sweepDevicesOfEndedSessions(prisma, { now: new Date() }))
          .then((n) => { if (n > 0) logger.info(`${n} e2ee device(s) of ended sessions retired`); })
          .catch((err) => logger.error('E2EE device retirement sweep failed', err)),
      },
      {
        // Les enveloppes E2EE jamais accusées s'effacent à 30 jours (#3706).
        name: 'e2ee-envelope-sweep',
        everyMs: 6 * HOUR_MS,
        atStart: false,
        run: () => createE2EEEnvelopeRelay({ prisma }).sweep()
          .then((n) => { if (n > 0) logger.info(`${n} unacknowledged e2ee envelope(s) swept after 30 days`); })
          .catch((err) => logger.error('E2EE envelope sweep failed', err)),
      },
      {
        // #19156 — un message de comparaison vit dix minutes : il disparaît au plus tard dix minutes après son échéance.
        name: 'e2ee-verification-sweep',
        everyMs: 10 * MINUTE_MS,
        atStart: false,
        run: () => deviceTrustRuntime(prisma).relay.sweep()
          .then((n) => { if (n > 0) logger.info(`${n} expired e2ee device verification message(s) swept`); })
          .catch((err) => logger.error('E2EE device verification sweep failed', err)),
      },
    ];
  }

  private expirySweeps(): readonly Sweep[] {
    const prisma = this.prismaClient;
    const broadcasts: Sweep = {
      // #26478 — une diffusion dont l'envoi s'est arrêté avec son processus reprend là où elle en était.
      name: 'broadcast-sweep',
      everyMs: BROADCAST_SWEEP_EVERY_MS,
      atStart: true,
      run: () => this.resumeBroadcasts()
        .catch((err) => logger.error('Interrupted broadcast sweep failed', err)),
    };
    // #17120 — le filet de l'index TTL : les numéros d'amis WhatsApp échus s'effacent.
    // Armée là seulement où une conversation externe peut exister (drapeau
    // `EXTERNAL_CONVERSATIONS`, jamais en production avant la signature) : aucune
    // purge ne tourne en production sans décision (#9223).
    const externalPeers: Sweep = {
      name: 'external-peer-retention-sweep',
      everyMs: HOUR_MS,
      atStart: true,
      run: () => purgeExpiredExternalPeers(prisma, new Date())
        .then((n) => { if (n > 0) logger.info(`${n} expired external peer address(es) erased`); })
        .catch((err) => logger.error('External peer retention sweep failed', errorName(err))),
    };
    // #20542 — une alerte « un Sang s'approche » échue (2 h) part de la base :
    // `expiresAt` ne faisait que la masquer. Armée là seulement où la position du
    // Sang est allumée (`BLOOD_LOCATION_ENABLED`, éteint en production) : aucune
    // purge ne tourne en production sans décision (#9223).
    const bloodAlerts: Sweep = {
      name: 'blood-proximity-notice-sweep',
      everyMs: HOUR_MS,
      atStart: true,
      run: () => purgeExpiredBloodProximityNotices(prisma, new Date())
        .then((n) => { if (n > 0) logger.info(`${n} expired blood proximity notification(s) erased`); })
        .catch((err) => logger.error('Blood proximity notification sweep failed', errorName(err))),
    };
    const achievements: Sweep = {
      name: 'achievement-announcements',
      everyMs: 5 * MINUTE_MS,
      atStart: true,
      run: () => this.announceDueAchievements(),
    };
    return [
      broadcasts,
      achievements,
      ...(externalConversationsEnabled(process.env) ? [externalPeers] : []),
      ...(bloodLocationSwitchedOn(process.env) ? [bloodAlerts] : []),
    ];
  }

  /** Sans service de notification partagé (le temps réel n'est pas monté), rien n'est repris : la passe suivante le fera. */
  private async resumeBroadcasts(): Promise<void> {
    const notifications = getSharedNotificationService();
    if (notifications === undefined) return;
    const { closed } = await resumeInterruptedBroadcasts({ prisma: this.prismaClient, emailService: this.emailService, notifications });
    if (closed > 0) logger.warn(`${closed} interrupted broadcast(s) closed: they left before broadcasts could resume`);
  }

  /** Les succès dont l'annonce a échoué (#26558). Sans service partagé, l'annonce s'écrirait sans que personne la reçoive. */
  private async announceDueAchievements(): Promise<void> {
    if (getSharedNotificationService() !== undefined) await announceDueAchievements(this.prismaClient);
  }

  private purges(): readonly Sweep[] {
    const prisma = this.prismaClient;
    return [
      {
        // Les entrées expirées du cache GeoIP n'étaient qu'IGNORÉES à la lecture : la
        // table, indexée par l'IP du client, retenait une entrée par IP distincte
        // depuis le démarrage (#9239). Le double du TTL de cinq minutes. Une levée est
        // attrapée par `arm`, et le battement suivant a lieu (#9474).
        name: 'geo-cache-purge',
        everyMs: 10 * MINUTE_MS,
        atStart: true,
        run: () => {
          const freed = cleanGeoCache();
          if (freed > 0) logger.info(`${freed} expired GeoIP cache entr(ies) freed`);
        },
      },
      {
        // LA CONSERVATION (#9614, #9642). ARMÉE seulement par `RETENTION_PURGE_ENABLED=true`
        // (staging) ; désarmée (production, en attendant le feu vert du porteur), elle
        // compte et journalise ce qu'elle effacerait, sans rien écrire.
        name: 'retention-sweep',
        everyMs: 24 * HOUR_MS,
        atStart: true,
        run: () => {
          const apply = retentionPurgeArmed();
          return sweepRetention(prisma, { apply })
            .then((report) => logger.info(apply ? 'Retention sweep applied' : 'Retention sweep (dry run — RETENTION_PURGE_ENABLED is not true): would purge', report))
            .catch((err) => logger.error('Retention sweep failed', err));
        },
      },
      {
        // #24284 — « Oublier notre échange » interrompu par une panne : la personne a demandé
        // l'effacement tout de suite, il se finit donc sans attendre l'interrupteur ci-dessous.
        // Ne touche que les têtes-à-têtes avec l'agent qui portent la marque de ce geste.
        name: 'forgotten-agent-exchange-resume',
        everyMs: 10 * MINUTE_MS,
        atStart: true,
        run: () => resumeForgottenExchanges({
          prisma,
          attachments: new AttachmentService(prisma),
          report: (message, error) => logger.error(message, errorName(error)),
        })
          .then(({ found, erased }) => { if (found > 0) logger.info(`${erased}/${found} forgotten agent exchange(s) erased`); })
          .catch((err) => logger.error('Forgotten agent exchange resume failed', errorName(err))),
      },
      {
        // #14643 — les conversations obsolètes, 48 h après leur obsolescence. ARMÉE
        // seulement par `OBSOLETE_CONVERSATION_PURGE_ENABLED=true` ; désarmée, elle
        // compte et journalise ce qu'elle effacerait.
        name: 'obsolete-conversation-purge',
        everyMs: OBSOLETE_PURGE_EVERY_MS,
        atStart: false,
        run: () => {
          const apply = obsoletePurgeArmed();
          return purgeObsoleteConversations(prisma, { apply, attachmentRemover: new AttachmentService(prisma) })
            .then((report) => logger.info(apply ? 'Obsolete conversation purge applied' : 'Obsolete conversation purge (dry run — OBSOLETE_CONVERSATION_PURGE_ENABLED is not true): would purge', report))
            .catch((err) => logger.error('Obsolete conversation purge failed', err));
        },
      },
      {
        // #26132 — les jetons push retirés ; désarmée sans PUSH_TOKEN_PURGE_ENABLED=true.
        name: 'push-token-purge',
        everyMs: PUSH_TOKEN_PURGE_EVERY_MS,
        atStart: true,
        run: () => {
          const apply = pushTokenPurgeArmed();
          return purgeInactivePushTokens(prisma, { apply })
            .then((report) => logger.info(apply ? 'Push token purge applied' : 'Push token purge (dry run — PUSH_TOKEN_PURGE_ENABLED is not true): would purge', report))
            .catch((err) => logger.error('Push token purge failed', err));
        },
      },
    ];
  }
}
