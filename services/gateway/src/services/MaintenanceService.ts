/**
 * Service de maintenance pour Meeshy
 * Gestion des tâches de maintenance automatiques
 */

import { PrismaClient } from '@meeshy/shared/prisma/client';
import { logger } from '../utils/logger';
import { buildDeletionPageUrl } from '../utils/email-secret-link';
import { AttachmentService } from './attachments';
import { EmailService } from './EmailService';
import { recomputeConversationLastMessageAt } from './messaging/messageRemovalEffects';
import { anonymizeMessagesOfDeletedAccount } from './messaging/anonymizeDeletedAccountMessages';
import { MediaService } from './MediaService';
import { sweepPendingPostMedia } from './posts/sweepPendingPostMedia';
import type { PostMediaByteRemover } from './posts/reclaimPostMediaBytes';
import { conversationMessageStatsService } from './ConversationMessageStatsService';
import type { SessionRevoker } from './admin/user-management.service';
import { purgeAccountIsolatedData, anonymizeUserIdentity } from './AccountPurgeService';
import { preparePurgedIdentityAnnounce } from './accountPurgeIdentityAnnounce';
import { endSharedLocationAfter } from './sharedLocation/sharedLocationDeps';
import { accountExitDepsOf, withAccountExit } from './relations/accountExitLive';
import { purgeMediaOfDeletedAccount } from './purgeDeletedAccountMedia';
import { runDailySoundFilePurge } from './posts/soundPurge';
import { deactivateCommunityMembershipsOfDeletedAccount } from './deactivateDeletedAccountCommunityMemberships';
import { communityMemberAnnouncerOverIO } from './community-member-broadcast';
import { cleanupExpiredData as sweepExpiredData, type ShareLinkRevocationLive } from './cleanupExpiredData';
import {
  RECIPIENT_LANG_SELECT,
  recipientDateLocale,
  recipientLanguage,
} from '../utils/recipient-language';
import { guardedInterval } from '../utils/guarded-timer';
import { cutTogetherWhere } from './together/togetherDeps';

export class MaintenanceService {
  private prisma: PrismaClient;
  private attachmentService: AttachmentService;
  private maintenanceInterval: NodeJS.Timeout | null = null;
  private dailyCleanupInterval: NodeJS.Timeout | null = null;
  // ✅ FIX BUG #1: Aligner avec getUserStatus() - 30 minutes pour offline
  // Permet l'état "away" (5-30 min) de fonctionner correctement
  private readonly OFFLINE_THRESHOLD_MINUTES = 30; // 30 minutes d'inactivité = hors ligne (cohérent avec getUserStatus)
  private readonly ORPHANED_ATTACHMENT_THRESHOLD_HOURS = 24; // 24 heures avant suppression des attachments orphelins
  private statusBroadcastCallback: ((userId: string, isOnline: boolean, isAnonymous: boolean) => void) | null = null;
  /**
   * Predicate qui retourne true si le userId/participantId est actuellement présent dans
   * la Map `connectedUsers` du SocketIOManager. Permet à `updateOfflineUsers` et au reset
   * de boot de NE PAS marquer offline (et NE PAS broadcaster) un utilisateur dont le socket
   * est encore vivant — protège contre le bug où un client passif (pas de heartbeat reçu
   * depuis 30min) se voit marqué offline par le cleanup périodique.
   */
  private isCurrentlyConnected: ((userId: string, isAnonymous: boolean) => boolean) | null = null;
  /**
   * Coupe les sockets d'un compte que le balayage vient de mettre hors service
   * (fin de période de grâce). Même contrat que `UserManagementService` (F9) :
   * injecté par le manager, résolu à l'appel, best-effort.
   */
  private sessionRevoker: SessionRevoker | null = null;
  /**
   * Le vivant qu'éteint la révocation des invités d'un lien expiré au
   * balayage journalier (#10440). Injecté par le manager, résolu à l'appel.
   */
  private shareLinkRevocationLive: ShareLinkRevocationLive = {};
  private lastDailyCleanup: Date | null = null;

  private emailService?: EmailService;
  /**
   * Le stockage qui rend les octets d'un `PostMedia` balayé. Distinct
   * d'`attachmentService` : celui-ci ne connaît que `MessageAttachment`, et
   * les deux tables ne partagent aucun chemin de suppression.
   */
  private readonly mediaService: PostMediaByteRemover;

  constructor(
    prisma: PrismaClient,
    attachmentService: AttachmentService,
    emailService?: EmailService,
    mediaService: PostMediaByteRemover = new MediaService(),
  ) {
    this.prisma = prisma;
    this.attachmentService = attachmentService;
    this.emailService = emailService;
    this.mediaService = mediaService;
  }

  /**
   * Définir une callback pour broadcaster les changements de statut
   */
  setStatusBroadcastCallback(callback: (userId: string, isOnline: boolean, isAnonymous: boolean) => void): void {
    this.statusBroadcastCallback = callback;
  }

  /**
   * Injecter le predicate qui dit si un user/participant est actuellement connecté
   * (présent dans la Map `connectedUsers` du SocketIOManager). Indispensable pour que
   * `updateOfflineUsers` n'écrase pas le statut online des sockets vivants mais passifs.
   */
  setIsCurrentlyConnected(predicate: (userId: string, isAnonymous: boolean) => boolean): void {
    this.isCurrentlyConnected = predicate;
  }

  /**
   * Injecter la coupure des sockets d'un compte mis hors service par le
   * balayage. Comme les deux capacités ci-dessus, elle vient du manager
   * Socket.IO — qui naît APRÈS ce service — et ce service ne l'atteint jamais
   * lui-même.
   */
  setSessionRevoker(revoker: SessionRevoker): void {
    this.sessionRevoker = revoker;
  }

  /**
   * Injecter le vivant (`io`, manager) dont `revokeShareLinkGuests` a besoin
   * pour annoncer le départ des invités d'un lien expiré et couper leurs
   * sockets (#10440) — même origine et même raison que les trois capacités
   * ci-dessus.
   */
  setShareLinkRevocationLive(live: ShareLinkRevocationLive): void {
    this.shareLinkRevocationLive = live;
  }

  /**
   * Démarrer les tâches de maintenance
   */
  async startMaintenanceTasks(): Promise<void> {
    logger.info('🚀 Démarrage des tâches de maintenance...');

    // Reset all stale online statuses from previous instance.
    // À ce stade, `connectedUsers` Map est généralement vide (boot avant l'init Socket.IO),
    // mais on respecte quand même le predicate au cas où startMaintenanceTasks serait
    // rappelé runtime (tests, admin tooling).
    try {
      const candidateUsers = this.isCurrentlyConnected
        ? (await this.prisma.user.findMany({ where: { isOnline: true }, select: { id: true } }))
            .filter(u => !this.isCurrentlyConnected!(u.id, false))
            .map(u => u.id)
        : null;
      const candidateAnon = this.isCurrentlyConnected
        ? (await this.prisma.participant.findMany({ where: { isOnline: true, type: 'anonymous' }, select: { id: true } }))
            .filter(p => !this.isCurrentlyConnected!(p.id, true))
            .map(p => p.id)
        : null;

      const [resetUsers, resetAnon] = await Promise.all([
        this.prisma.user.updateMany({
          where: candidateUsers ? { id: { in: candidateUsers } } : { isOnline: true },
          data: { isOnline: false }
        }),
        this.prisma.participant.updateMany({
          where: candidateAnon
            ? { id: { in: candidateAnon }, type: 'anonymous' }
            : { isOnline: true, type: 'anonymous' },
          data: { isOnline: false }
        })
      ]);
      logger.info(`🔄 Reset presence: ${resetUsers.count} users, ${resetAnon.count} anonymous`);
    } catch (error) {
      logger.error('❌ Failed to reset stale presence on startup:', error);
    }

    // OPTIMISATION: Tâche de maintenance pour l'état en ligne/hors ligne (toutes les 15 secondes)
    // Ancien: 60000ms (60s) -> Nouveau: 15000ms (15s) = 4x plus rapide
    //
    // Callback NON-async + `void … .catch(…)` — forme bénie des services frères
    // (ExpiredMessagesCleanupService, CallService). Un `setInterval(async () =>
    // { await … })` n'attend pas son callback : un rejet n'a aucun try/catch
    // englobant où être vu, et sous le `--unhandled-rejections=throw` par défaut
    // de Node 22 son seul effet serait l'ARRÊT du process — toute la passerelle
    // tombée pour une passe de maintenance best-effort (leçon 230/307). Ne jamais
    // s'appuyer sur le try/catch interne du callee : il est faux dès qu'une
    // instruction non gardée précède son propre catch.
    this.maintenanceInterval = guardedInterval({ name: 'maintenance', everyMs: 15000, logger, run: () => {
      logger.debug('🔄 Exécution de la tâche de maintenance automatique...');
      void this.updateOfflineUsers().catch((error) =>
        logger.error('❌ Tâche de maintenance périodique échouée:', error)
      );
    } }); // Vérifier toutes les 15 secondes (4x plus rapide)
    this.maintenanceInterval.unref?.();

    // Tâche de nettoyage journalier (toutes les heures, mais ne s'exécute qu'une fois par jour)
    this.dailyCleanupInterval = guardedInterval({ name: 'maintenance-daily-cleanup', everyMs: 60 * 60 * 1000, logger, run: () => {
      void this.runDailyCleanup().catch((error) =>
        logger.error('❌ Nettoyage journalier périodique échoué:', error)
      );
    } }); // Vérifier toutes les heures
    this.dailyCleanupInterval.unref?.();

    // Exécuter immédiatement le nettoyage journalier au démarrage
    await this.runDailyCleanup();

    logger.info('✅ Tâches de maintenance démarrées (intervalle: 15s pour statuts, 1h pour nettoyage journalier)');
  }

  /**
   * Arrêter les tâches de maintenance
   */
  stopMaintenanceTasks(): void {
    if (this.maintenanceInterval) {
      clearInterval(this.maintenanceInterval);
      this.maintenanceInterval = null;
    }
    if (this.dailyCleanupInterval) {
      clearInterval(this.dailyCleanupInterval);
      this.dailyCleanupInterval = null;
    }
    logger.info('🛑 Tâches de maintenance arrêtées');
  }

  /**
   * Mettre à jour les utilisateurs hors ligne basé sur leur dernière activité
   */
  private async updateOfflineUsers(): Promise<void> {
    try {
      const offlineThreshold = new Date();
      offlineThreshold.setMinutes(offlineThreshold.getMinutes() - this.OFFLINE_THRESHOLD_MINUTES);

      // Trouver tous les utilisateurs marqués comme en ligne mais inactifs depuis plus de 30 minutes
      const inactiveUsersRaw = await this.prisma.user.findMany({
        where: {
          isOnline: true,
          lastActiveAt: {
            lt: offlineThreshold
          },
          isActive: true
        },
        select: {
          id: true,
          username: true,
          lastActiveAt: true
        }
      });

      // Filtrer ceux dont le socket est encore vivant — éviter de marquer offline un
      // client passif qui n'envoie pas de heartbeat mais reste connecté.
      const inactiveUsers = this.isCurrentlyConnected
        ? inactiveUsersRaw.filter(u => !this.isCurrentlyConnected!(u.id, false))
        : inactiveUsersRaw;
      const skippedConnected = inactiveUsersRaw.length - inactiveUsers.length;
      if (skippedConnected > 0) {
        logger.info(`🛡️ [CLEANUP] ${skippedConnected} utilisateurs préservés (socket toujours vivant malgré lastActiveAt > ${this.OFFLINE_THRESHOLD_MINUTES}min)`);
      }

      if (inactiveUsers.length > 0) {
        await this.prisma.user.updateMany({
          where: {
            id: {
              in: inactiveUsers.map(user => user.id)
            }
          },
          data: {
            isOnline: false
          }
        });

        // Broadcaster le changement pour que les clients mettent à jour leur UI
        if (this.statusBroadcastCallback) {
          for (const u of inactiveUsers) {
            this.statusBroadcastCallback(u.id, false, false);
          }
        }

        logger.warn(`🔄 [CLEANUP] ${inactiveUsers.length} utilisateurs marqués comme hors ligne (inactifs depuis >${this.OFFLINE_THRESHOLD_MINUTES}min)`, {
          users: inactiveUsers.map(u => ({
            id: u.id,
            username: u.username,
            lastActiveAt: u.lastActiveAt,
            inactiveMinutes: Math.floor((Date.now() - u.lastActiveAt.getTime()) / 60000)
          }))
        });
      } else {
        logger.debug(`✅ [CLEANUP] Aucun utilisateur inactif à nettoyer`);
      }

      // CORRECTION: Gérer également les participants anonymes inactifs
      const inactiveAnonymousRaw = await this.prisma.participant.findMany({
        where: {
          isOnline: true,
          type: 'anonymous',
          lastActiveAt: {
            lt: offlineThreshold
          },
          isActive: true
        },
        select: {
          id: true,
          displayName: true,
          lastActiveAt: true
        }
      });

      // Même protection : ne pas marquer offline les participants anonymes dont le socket est vivant.
      const inactiveAnonymous = this.isCurrentlyConnected
        ? inactiveAnonymousRaw.filter(p => !this.isCurrentlyConnected!(p.id, true))
        : inactiveAnonymousRaw;
      const skippedAnonConnected = inactiveAnonymousRaw.length - inactiveAnonymous.length;
      if (skippedAnonConnected > 0) {
        logger.info(`🛡️ [CLEANUP] ${skippedAnonConnected} participants anonymes préservés (socket toujours vivant)`);
      }

      if (inactiveAnonymous.length > 0) {
        await this.prisma.participant.updateMany({
          where: {
            id: {
              in: inactiveAnonymous.map(participant => participant.id)
            }
          },
          data: {
            isOnline: false
          }
        });

        // Broadcaster le changement pour que les clients mettent à jour leur UI
        if (this.statusBroadcastCallback) {
          for (const p of inactiveAnonymous) {
            this.statusBroadcastCallback(p.id, false, true);
          }
        }

        logger.warn(`🔄 [CLEANUP] ${inactiveAnonymous.length} participants anonymes marqués comme hors ligne (inactifs depuis >${this.OFFLINE_THRESHOLD_MINUTES}min)`, {
          participants: inactiveAnonymous.map(p => ({
            id: p.id,
            displayName: p.displayName,
            lastActiveAt: p.lastActiveAt,
            inactiveMinutes: Math.floor((Date.now() - p.lastActiveAt.getTime()) / 60000)
          }))
        });
      } else {
        logger.debug(`✅ [CLEANUP] Aucun participant anonyme inactif à nettoyer`);
      }
    } catch (error) {
      logger.error('❌ Erreur lors de la mise à jour des utilisateurs hors ligne:', error);
    }
  }

  /**
   * Mettre à jour manuellement l'état en ligne/hors ligne d'un utilisateur
   */
  async updateUserOnlineStatus(userId: string, isOnline: boolean, broadcast: boolean = false): Promise<void> {
    try {
      // lastActiveAt mis à jour uniquement à la connexion (= opération utilisateur réelle)
      // À la déconnexion, on garde le dernier lastActiveAt pour que le calcul
      // VERT→ORANGE→GRIS reflète la vraie dernière activité
      const updateData: { isOnline: boolean; lastActiveAt?: Date } = { isOnline };
      if (isOnline) {
        updateData.lastActiveAt = new Date();
      }

      await this.prisma.user.update({
        where: { id: userId },
        data: updateData
      });

      logger.info(`👤 Statut utilisateur ${userId} mis à jour: ${isOnline ? 'en ligne' : 'hors ligne'}`);

      if (broadcast && this.statusBroadcastCallback) {
        this.statusBroadcastCallback(userId, isOnline, false);
      }
    } catch (error) {
      logger.error(`❌ Erreur lors de la mise à jour du statut de l'utilisateur ${userId}:`, error);
    }
  }

  /**
   * ✅ FIX BUG #2: Mettre à jour lastActiveAt sans changer isOnline
   * Appelé lors d'activités: typing, envoi de message, etc.
   * Permet de garder l'utilisateur "online" (vert) tant qu'il est actif
   */
  async updateUserLastActive(userId: string, isAnonymous: boolean = false): Promise<void> {
    try {
      if (isAnonymous) {
        await this.prisma.participant.update({
          where: { id: userId },
          data: {
            lastActiveAt: new Date()
          }
        });
      } else {
        await this.prisma.user.update({
          where: { id: userId },
          data: {
            lastActiveAt: new Date()
          }
        });
      }

      logger.debug(`⏱️  LastActive mis à jour pour ${isAnonymous ? 'participant anonyme' : 'utilisateur'} ${userId}`);
    } catch (error) {
      // Ne pas logger en erreur car ce n'est pas critique
      logger.debug(`⚠️  Erreur mise à jour lastActive pour ${userId}:`, error);
    }
  }

  /**
   * Mettre à jour manuellement l'état en ligne/hors ligne d'un participant anonyme
   */
  async updateAnonymousOnlineStatus(participantId: string, isOnline: boolean, broadcast: boolean = false): Promise<void> {
    try {
      const updateData: { isOnline: boolean; lastActiveAt?: Date } = { isOnline };
      if (isOnline) {
        updateData.lastActiveAt = new Date();
      }

      await this.prisma.participant.update({
        where: { id: participantId },
        data: updateData
      });

      logger.info(`👤 Statut participant anonyme ${participantId} mis à jour: ${isOnline ? 'en ligne' : 'hors ligne'}`);

      if (broadcast && this.statusBroadcastCallback) {
        this.statusBroadcastCallback(participantId, isOnline, true);
      }
    } catch (error) {
      logger.error(`❌ Erreur lors de la mise à jour du statut du participant anonyme ${participantId}:`, error);
    }
  }

  /**
   * Exécuter les tâches de nettoyage journalier
   * Ne s'exécute qu'une fois par jour (entre 2h et 3h du matin)
   */
  private async runDailyCleanup(): Promise<void> {
    const now = new Date();
    const currentHour = now.getHours();

    // Vérifier si on est dans la fenêtre de nettoyage (2h-3h du matin)
    const isInCleanupWindow = currentHour >= 2 && currentHour < 3;

    // Vérifier si le nettoyage a déjà été fait aujourd'hui
    const lastCleanupDate = this.lastDailyCleanup?.toDateString();
    const todayDate = now.toDateString();
    const alreadyRunToday = lastCleanupDate === todayDate;

    if (isInCleanupWindow && !alreadyRunToday) {
      logger.info('🧹 [DAILY CLEANUP] Démarrage du nettoyage journalier...');

      try {
        await this.cleanupOrphanedAttachments();

        // ... et son JUMEAU côté publication. Les deux tables portent la même
        // forme d'abandon (un média téléversé que rien n'a réclamé) ; une
        // seule des deux était moissonnée.
        await this.cleanupOrphanedPostMedia();

        await this.cleanupEmptyMessages();

        await this.cleanupExpiredData();

        // #9854 — fichier d'un son retiré sans plus aucun usage. Coupé tant que
        // `SOUND_FILE_PURGE_ENABLED` n'est pas levé (staging d'abord).
        await runDailySoundFilePurge(this.prisma, logger);

        await this.processAccountDeletionRequests();

        this.lastDailyCleanup = now;
        logger.info('✅ [DAILY CLEANUP] Nettoyage journalier terminé avec succès');
      } catch (error) {
        logger.error('❌ [DAILY CLEANUP] Erreur lors du nettoyage journalier:', error);
      }
    } else if (!isInCleanupWindow && !alreadyRunToday) {
      logger.debug(`⏰ [DAILY CLEANUP] En attente de la fenêtre de nettoyage (2h-3h), heure actuelle: ${currentHour}h`);
    }
  }

  /**
   * Nettoyer les attachments orphelins
   * Supprime les attachments qui ne sont pas liés à un message et qui ont plus de 24h
   */
  private async cleanupOrphanedAttachments(): Promise<void> {
    try {
      logger.info('🧹 [CLEANUP] Démarrage du nettoyage des attachments orphelins...');

      const orphanedThreshold = new Date();
      orphanedThreshold.setHours(orphanedThreshold.getHours() - this.ORPHANED_ATTACHMENT_THRESHOLD_HOURS);

      // Trouver tous les attachments qui :
      // 1. Ne sont pas liés à un message (messageId null)
      // 2. Ont été créés il y a plus de 24 heures
      //
      // #19801 — CE QUE CETTE CLAUSE APPARIE, ET CE QU'ELLE N'APPARIE PAS.
      // `{ messageId: null }` est une ÉGALITÉ sous MongoDB : elle exige la clé
      // PRÉSENTE et nulle. Elle repose donc entièrement sur la discipline
      // d'ÉCRITURE des créateurs, qui posent tous la clé — `UploadProcessor`
      // (`messageId: messageId || null`) et `tus-handler` (branche MESSAGE,
      // depuis #19801). Un futur créateur qui l'omettrait redeviendrait
      // invisible ici, SANS erreur : ce balayage rendrait une liste vide et
      // journaliserait qu'il n'a rien trouvé.
      //
      // Elle n'apparie pas l'ARRIÉRÉ laissé par `tus-handler` avant #19801 (clé
      // absente), et c'est VOULU : `...unsetOrNull('messageId')` le ramasserait
      // d'un coup, c'est-à-dire purgerait une population que personne n'a
      // mesurée — ce que la directive porteur du 2026-10-03 interdit sans feu
      // vert. Le sort de cet arriéré est une décision séparée (#19801).
      const orphanedAttachments = await this.prisma.messageAttachment.findMany({
        where: {
          messageId: null,
          createdAt: {
            lt: orphanedThreshold
          }
        },
        select: {
          id: true,
          originalName: true,
          fileSize: true,
          createdAt: true,
          uploadedBy: true,
          fileUrl: true
        }
      });

      if (orphanedAttachments.length === 0) {
        logger.info('✅ [CLEANUP] Aucun attachment orphelin trouvé');
        return;
      }

      logger.info(`🗑️  [CLEANUP] ${orphanedAttachments.length} attachments orphelins trouvés, suppression en cours...`);

      let successCount = 0;
      let failCount = 0;
      let skippedCount = 0;
      let totalSize = 0;

      for (const attachment of orphanedAttachments) {
        try {
          if (await this.isReferencedAsProfileMedia(attachment.fileUrl)) {
            skippedCount++;
            continue;
          }

          await this.attachmentService.deleteAttachment(attachment.id);
          successCount++;
          totalSize += attachment.fileSize;

          logger.debug(`🗑️  [CLEANUP] Attachment supprimé: ${attachment.originalName} (${attachment.fileSize} bytes, créé le ${attachment.createdAt.toISOString()})`);
        } catch (error) {
          failCount++;
          logger.error(`❌ [CLEANUP] Erreur suppression attachment ${attachment.id}:`, error);
        }
      }

      const totalSizeMB = (totalSize / (1024 * 1024)).toFixed(2);
      logger.info(`✅ [CLEANUP] Nettoyage terminé: ${successCount} attachments supprimés (${totalSizeMB} MB libérés), ${skippedCount} médias de profil conservés, ${failCount} échecs`);

    } catch (error) {
      logger.error('❌ [CLEANUP] Erreur lors du nettoyage des attachments orphelins:', error);
    }
  }

  /**
   * Ramasser les `PostMedia` restés EN ATTENTE au-delà du même seuil que les
   * pièces jointes de message orphelines.
   *
   * Le geste qui les produit est le plus banal du produit : ouvrir un
   * composer de publication, joindre des médias, fermer sans publier. Aucun
   * client ne rappelle après un onglet refermé — c'est pourquoi la garde vit
   * ici et pas dans le composer. Voir `posts/sweepPendingPostMedia.ts` pour
   * l'ordre (octets avant ligne) et le prédicat PARTAGÉ avec la réclamation.
   *
   * Les échecs sont ABSORBÉS, comme ceux de son jumeau : une passe qui
   * rejetterait emporterait le reste du nettoyage journalier avec elle.
   */
  private async cleanupOrphanedPostMedia(): Promise<void> {
    try {
      const olderThan = new Date();
      olderThan.setHours(olderThan.getHours() - this.ORPHANED_ATTACHMENT_THRESHOLD_HOURS);

      const { swept, reclaimed } = await sweepPendingPostMedia(this.prisma, this.mediaService, { olderThan });

      if (swept === 0) {
        logger.info('✅ [CLEANUP] Aucun média de publication abandonné');
        return;
      }
      logger.info(`✅ [CLEANUP] ${swept} média(s) de publication abandonné(s) supprimé(s), ${reclaimed} fichier(s) récupéré(s)`);
    } catch (error) {
      logger.error('❌ [CLEANUP] Erreur lors du nettoyage des médias de publication abandonnés:', error);
    }
  }

  /**
   * Un upload de profil (avatar/bannière de User, Conversation ou Community)
   * passe par POST /attachments/upload et reste messageId:null — il est donc
   * indiscernable d'un orphelin. On le protège en vérifiant si son fileUrl
   * (relatif) est référencé, en forme relative ou absolue, par un champ
   * avatar/banner : le match par suffixe couvre les deux formes.
   */
  private async isReferencedAsProfileMedia(fileUrl: string | null | undefined): Promise<boolean> {
    if (!fileUrl) {
      return false;
    }

    const referencesFileUrl = {
      OR: [
        { avatar: { endsWith: fileUrl } },
        { banner: { endsWith: fileUrl } }
      ]
    };

    const [user, conversation, community] = await Promise.all([
      this.prisma.user.findFirst({ where: referencesFileUrl, select: { id: true } }),
      this.prisma.conversation.findFirst({ where: referencesFileUrl, select: { id: true } }),
      this.prisma.community.findFirst({ where: referencesFileUrl, select: { id: true } })
    ]);

    return Boolean(user || conversation || community);
  }

  /**
   * Nettoyer les messages vides (pas de contenu et pas d'attachement)
   * Ces messages fantômes peuvent apparaître suite à des envois interrompus
   * ou des suppressions partielles d'attachements
   */
  private async cleanupEmptyMessages(): Promise<void> {
    try {
      logger.info('🧹 [CLEANUP] Démarrage du nettoyage des messages vides...');

      // Un âge se compte en heures RÉELLES : `setHours(getHours() - 24)` compte en
      // heures d'horloge locale et vaut 25 h le jour du passage à l'heure d'hiver.
      const staleThreshold = new Date(Date.now() - this.ORPHANED_ATTACHMENT_THRESHOLD_HOURS * 3_600_000);

      // Trouver les messages vides via MongoDB raw query :
      // content whitespace-only ($regex), pas de soft-delete, >24h,
      // et pas d'attachements liés (lookup + match vide).
      //
      // #13027 — un message CHIFFRÉ n'est jamais vide : `MessageProcessor`
      // enregistre `content: ''` pour les modes `server` et `hybrid`, le texte
      // vivant dans `encryptedContent`. Les deux marques l'excluent, chacune
      // seule suffit : `encryptedContent: null` ne retient que l'absent ou le nul.
      const emptyMessages = await this.prisma.message.findRaw({
        filter: {
          content: { $regex: '^\\s*$' },
          isEncrypted: { $ne: true },
          encryptedContent: null,
          deletedAt: null,
          createdAt: { $lt: { $date: staleThreshold.toISOString() } },
        },
        options: {
          // `conversationId` est projeté pour le recalcul de `lastMessageAt`,
          // plus bas : sans lui, ce balayage retire le message mais laisse la
          // conversation triée dessus.
          projection: { _id: 1, conversationId: 1 },
        },
      }) as unknown as Array<{ _id: { $oid: string }; conversationId?: { $oid: string } | string }>;

      if (!emptyMessages.length) {
        logger.info('✅ [CLEANUP] Aucun message vide trouvé');
        return;
      }

      const conversationOf = new Map<string, string>();
      for (const doc of emptyMessages) {
        const conversationId = typeof doc.conversationId === 'string'
          ? doc.conversationId
          : doc.conversationId?.$oid;
        if (conversationId) conversationOf.set(doc._id.$oid, conversationId);
      }

      const candidateIds = emptyMessages.map(m => m._id.$oid);

      // Filtrer ceux qui ont des attachements (relation MessageAttachment.messageId)
      const withAttachments = await this.prisma.messageAttachment.findMany({
        where: { messageId: { in: candidateIds } },
        select: { messageId: true },
        distinct: ['messageId'],
      });

      const attachedSet = new Set(withAttachments.map(a => a.messageId).filter(Boolean));
      const toDelete = candidateIds.filter(id => !attachedSet.has(id));

      if (toDelete.length === 0) {
        logger.info('✅ [CLEANUP] Aucun message vide sans attachement trouvé');
        return;
      }

      logger.info(`🗑️  [CLEANUP] ${toDelete.length} messages vides trouvés, soft-delete en cours...`);

      const result = await this.prisma.message.updateMany({
        where: { id: { in: toDelete } },
        data: { deletedAt: new Date() },
      });

      logger.info(`✅ [CLEANUP] ${result.count} messages vides soft-deleted`);

      // Quatrième écrivain de `deletedAt` sur un message, et le seul en LOT.
      // Il n'appelle pas `applyMessageRemovalEffects` : un message vide (contenu
      // blanc, aucun attachement — c'est le critère de sélection) ne porte aucun
      // `/l/<token>`, il n'y a donc rien à désactiver. Reste le curseur de la
      // liste des conversations, qu'il laissait pointer sur le message fantôme
      // qu'il venait justement de retirer. Dédupliqué par conversation : le
      // recalcul est le même pour dix messages d'une même conversation.
      const touchedConversations = [
        ...new Set(toDelete.map((id) => conversationOf.get(id)).filter((id): id is string => Boolean(id))),
      ];
      for (const conversationId of touchedConversations) {
        try {
          await recomputeConversationLastMessageAt(this.prisma, conversationId);
        } catch (error) {
          logger.error(`❌ [CLEANUP] Recalcul lastMessageAt échoué pour conversation=${conversationId}:`, error);
        }

        // Les compteurs de conversation, eux, ne peuvent pas être décrémentés
        // ici : ce balayage ne tient de ses messages que leur id et leur
        // conversation, jamais l'auteur ni le contenu qu'un décrément demande.
        // Le recalcul autoritatif est donc le seul geste possible — et il
        // répare en passant la dérive déjà accumulée. Il ne s'applique qu'aux
        // conversations dont les compteurs existent : un balayage nocturne ne
        // doit pas se mettre à FABRIQUER des lignes à la place des lecteurs.
        try {
          await conversationMessageStatsService.recomputeIfTracked(this.prisma, conversationId);
        } catch (error) {
          logger.error(`❌ [CLEANUP] Recalcul des compteurs échoué pour conversation=${conversationId}:`, error);
        }
      }
    } catch (error) {
      logger.error('❌ [CLEANUP] Erreur lors du nettoyage des messages vides:', error);
    }
  }

  /**
   * Nettoyer les sessions expirées et les données temporaires
   */
  async cleanupExpiredData(): Promise<void> {
    await sweepExpiredData(this.prisma, this.shareLinkRevocationLive);
  }

  /**
   * Un compte dont la période de grâce est échue est hors service dès la
   * transaction ci-dessus ; un socket qui lui resterait ouvert continuerait de
   * recevoir ses fils temps réel et d'émettre des `typing:start` lus « en
   * ligne ». Après l'écriture, jamais avant ; ne lève jamais — la ligne est
   * déjà posée, et un échec ici ne doit pas être compté comme une expiration
   * ratée par l'appelant.
   */
  private async revokeSessionsOfDeletedAccount(userId: string): Promise<void> {
    // #17022 — ses séances « ensemble » s'arrêtent chez les deux ; ne rejette jamais.
    await cutTogetherWhere({ userId });
    const revoke = this.sessionRevoker;
    if (!revoke) return;
    try {
      await revoke(userId);
    } catch (error) {
      logger.warn(`⚠️ [DELETION] Session revocation failed for deleted account user=${userId}:`, error);
    }
  }

  /**
   * Motif commun aux cinq catégories de purge/anonymisation d'un compte
   * expiré, ci-dessous : un appel best-effort, après l'écriture qui a déjà
   * fait passer la ligne en `GRACE_PERIOD_EXPIRED` — un échec ne doit jamais
   * faire compter l'expiration elle-même comme ratée par l'appelant.
   *
   * L'échec est JOURNALISÉ, il n'est PAS rejoué : la passe n'élit que les
   * demandes `CONFIRMED` (`processAccountDeletionRequests`), et celle-ci ne
   * l'est plus — la prochaine passe horaire ne revient pas sur l'étape. Chacune
   * est idempotente par construction (cf. son propre module), ce qui PERMET un
   * rejeu sans le faire exister ; rejouer jusqu'au succès est #10021. Le seul
   * rejeu actuel est le second appel de la route « supprimer maintenant » (au
   * clic de la personne, erreurs avalées), pour deux de ces étapes seulement.
   */
  private async bestEffortDeletionStep(userId: string, label: string, step: () => Promise<unknown>): Promise<void> {
    try {
      await step();
    } catch (error) {
      logger.warn(`⚠️ [DELETION] ${label} failed for expired account user=${userId}:`, error);
    }
  }

  /**
   * Les trois tables ISOLÉES d'un compte supprimé (#3632) — sessions, profil
   * vocal, liens de partage créés. Ne dépend PAS d'un clic sur le lien
   * « supprimer maintenant » du rappel hebdomadaire : la promesse publique
   * (« après 30 jours, suppression définitive ») est une échéance, pas une
   * action que l'utilisateur doit encore déclencher lui-même.
   */
  private purgeIsolatedDataOfExpiredAccount(userId: string): Promise<void> {
    return this.bestEffortDeletionStep(userId, 'Isolated-data purge', () => purgeAccountIsolatedData(this.prisma, userId, {
      shareLinkLive: this.shareLinkRevocationLive,
      endSharedLocation: (id) =>
        endSharedLocationAfter({ prisma: this.prisma, io: this.shareLinkRevocationLive?.resolveIO?.() ?? undefined, report: (error) => logger.warn(`[DELETION] shared location not ended user=${id}`, error) }, id, { forget: true }),
    }));
  }

  /**
   * `privacy.json` promet, à la fin de la grâce : « les messages dans les
   * conversations partagées sont anonymisés » — une exception NOMMÉE à
   * « suppression définitive de toutes vos données personnelles », pas une
   * omission. Détail : `services/messaging/anonymizeDeletedAccountMessages.ts`.
   */
  private purgeMessagesOfDeletedAccount(userId: string): Promise<void> {
    return this.bestEffortDeletionStep(userId, 'Message anonymization', () => anonymizeMessagesOfDeletedAccount(this.prisma, userId));
  }

  /**
   * Les médias physiques du compte — `MessageAttachment`/`PostMedia` — la
   * classe que ni #5688 (tables isolées, sans octets) ni #5689 (messages,
   * lignes déjà anonymisées) ne couvraient. Exécuté APRÈS
   * `purgeMessagesOfDeletedAccount` : les attachments des messages du compte
   * sont déjà supprimés par #5689 à ce stade, ce balayage-ci couvre ce qui
   * reste (attachments en attente, messages déjà `deletedAt` avant #5689,
   * tout `PostMedia`). Détail : `services/purgeDeletedAccountMedia.ts`.
   */
  private purgeMediaOfExpiredAccount(userId: string): Promise<void> {
    return this.bestEffortDeletionStep(userId, 'Media purge', () => purgeMediaOfDeletedAccount(this.prisma, this.attachmentService, this.mediaService, userId));
  }

  /**
   * L'identité (#5691) de la ligne `User` — `updateMany` filtré sur le
   * marqueur déjà posé, rejouable sans effet de bord. Dernière des quatre
   * catégories promises par `privacy.json` (#4183 critère 7) : après cet
   * appel, la ligne `User` ne porte plus aucun champ PII identifiant.
   */
  private anonymizeIdentityOfExpiredAccount(userId: string): Promise<void> {
    return this.bestEffortDeletionStep(userId, 'Identity anonymization', () => anonymizeUserIdentity(this.prisma, userId));
  }

  /**
   * L'identité anonymisée atteint les listes déjà en cache des autres (#23314).
   * Appelée AVANT `purgeIsolatedDataOfExpiredAccount`, qui efface `UserRelation`
   * et `FriendRequest` : l'audience ne serait plus calculable après lui.
   *
   * **Elle ne lève JAMAIS, et c'est sa seule obligation ici.** Les quatre étapes
   * qui la suivent sont la purge elle-même — ce que `privacy.json` promet —, et
   * un accroc sur ce canal LATÉRAL ne doit pas les faire sauter. Sans
   * Socket.IO, elle ne lit rien et rend une annonce muette.
   */
  private async prepareAnonymizedIdentityAnnounce(userId: string): Promise<() => Promise<void>> {
    const report = (error: unknown) => logger.warn(`⚠️ [DELETION] Anonymized identity not announced for user=${userId}:`, error);
    try {
      return await preparePurgedIdentityAnnounce({ io: this.shareLinkRevocationLive?.resolveIO?.() ?? undefined, prisma: this.prisma, report }, userId);
    } catch (error) {
      report(error);
      return async () => undefined;
    }
  }

  /**
   * Aucun des trois chemins de suppression de compte ne touchait
   * `CommunityMember` (#5801) : un compte purgé restait compté comme membre
   * ACTIF de chaque communauté qu'il avait rejointe. Même geste que le
   * départ volontaire et le retrait admin (#5760/#5799/#5800) —
   * `isActive: false` + `leftAt` — jamais un `deleteMany`, pour la même
   * raison qu'eux : l'historique de modération de la communauté survit.
   * Le départ s'annonce aux membres restants par le serveur Socket.IO injecté
   * (#18769) ; sans serveur, il n'y a aucune socket à prévenir.
   */
  private deactivateCommunityMembershipsOfExpiredAccount(userId: string): Promise<void> {
    const announce = communityMemberAnnouncerOverIO(this.prisma, this.shareLinkRevocationLive?.resolveIO?.());
    return this.bestEffortDeletionStep(userId, 'Community membership deactivation', () => deactivateCommunityMembershipsOfDeletedAccount(this.prisma, userId, announce));
  }

  /**
   * Traiter les demandes de suppression de compte :
   * 1. Expirer les grace periods terminées (CONFIRMED -> GRACE_PERIOD_EXPIRED),
   *    révoquer les sessions, purger les données isolées (#3632), anonymiser
   *    les messages (#5689) puis les médias (#5690) du compte, anonymiser son
   *    identité (#5691), l'annoncer aux listes déjà en cache des autres
   *    (#23314), désactiver ses adhésions aux communautés (#5801)
   * 2. Envoyer les rappels hebdomadaires pour les requests GRACE_PERIOD_EXPIRED
   */
  private async processAccountDeletionRequests(): Promise<void> {
    try {
      const now = new Date();

      // 1. Expiration des grace periods
      const expiredRequests = await this.prisma.accountDeletionRequest.findMany({
        where: {
          status: 'CONFIRMED',
          gracePeriodEndsAt: { lt: now }
        }
      });

      if (expiredRequests.length > 0) {
        let expiredCount = 0;
        for (const req of expiredRequests) {
          try {
            await withAccountExit(accountExitDepsOf({ prisma: this.prisma, io: this.shareLinkRevocationLive?.resolveIO?.() ?? undefined, report: (error) => logger.warn(`[DELETION] listening/battery not cleared user=${req.userId}`, error) }), req.userId, { write: () => this.prisma.$transaction([
              this.prisma.accountDeletionRequest.update({
                where: { id: req.id },
                data: { status: 'GRACE_PERIOD_EXPIRED' }
              }),
              this.prisma.user.update({
                where: { id: req.userId },
                data: { isActive: false, deletedAt: new Date() }
              })
            ]), afterWrite: () => this.revokeSessionsOfDeletedAccount(req.userId), forget: true });
            expiredCount++;
            // #23314 — les deux audiences AVANT l'effacement des liens, l'annonce APRÈS l'anonymisation.
            const announceAnonymizedIdentity = await this.prepareAnonymizedIdentityAnnounce(req.userId);
            await this.purgeIsolatedDataOfExpiredAccount(req.userId);
            await this.purgeMessagesOfDeletedAccount(req.userId);
            await this.purgeMediaOfExpiredAccount(req.userId);
            await this.anonymizeIdentityOfExpiredAccount(req.userId);
            await this.bestEffortDeletionStep(req.userId, 'Anonymized-identity announce', announceAnonymizedIdentity);
            await this.deactivateCommunityMembershipsOfExpiredAccount(req.userId);
          } catch (error) {
            logger.error(`❌ [DELETION] Failed to expire request=${req.id} for user=${req.userId}:`, error);
          }
        }
        logger.info(`🗑️  [DELETION] ${expiredCount}/${expiredRequests.length} grace periods expired`);
      }

      // 2. Rappels hebdomadaires
      const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

      const reminderRequests = await this.prisma.accountDeletionRequest.findMany({
        where: {
          status: 'GRACE_PERIOD_EXPIRED',
          OR: [
            { lastReminderAt: null },
            { lastReminderAt: { lt: sevenDaysAgo } }
          ]
        },
        include: {
          user: {
            select: { email: true, displayName: true, firstName: true, ...RECIPIENT_LANG_SELECT }
          }
        }
      });

      if (reminderRequests.length > 0 && this.emailService) {
        for (const req of reminderRequests) {
          try {
            const user = req.user;
            if (!user?.email) continue;

            const name = user.displayName || user.firstName || 'Utilisateur';

            // We need the raw tokens to build links, but we only store hashes.
            // The reminder email uses confirmTokenHash for delete-now and cancelTokenHash for cancel.
            // Since we can't reverse hashes, we pass the hash directly — the links will use a
            // special hash-based lookup. Actually, the routes expect raw tokens that get hashed.
            // So for reminders, we generate new tokens and update the hashes.
            const crypto = await import('crypto');
            const newConfirmToken = crypto.randomBytes(32).toString('base64url');
            const newCancelToken = crypto.randomBytes(32).toString('base64url');
            const newConfirmHash = crypto.createHash('sha256').update(newConfirmToken).digest('hex');
            const newCancelHash = crypto.createHash('sha256').update(newCancelToken).digest('hex');

            await this.prisma.accountDeletionRequest.update({
              where: { id: req.id },
              data: {
                confirmTokenHash: newConfirmHash,
                cancelTokenHash: newCancelHash,
                lastReminderAt: now,
                reminderCount: { increment: 1 },
              }
            });

            // #10859 — la page web, jeton dans le fragment : les anciennes
            // adresses `GET` de la passerelle (`delete-now`, `cancel`) ne font
            // plus que rediriger vers elle, et journalisaient le jeton.
            const deleteNowLink = buildDeletionPageUrl('purge', newConfirmToken);
            const cancelLink = buildDeletionPageUrl('cancel', newCancelToken);
            // La date se lit DANS l'e-mail, donc dans la langue de l'e-mail :
            // un `'fr-FR'` en dur datait « à la française » un courrier
            // allemand ou espagnol.
            const lang = recipientLanguage(user, 'en');
            const gracePeriodEndDate = req.gracePeriodEndsAt
              ? req.gracePeriodEndsAt.toLocaleDateString(
                  recipientDateLocale(user, 'en'),
                  { day: 'numeric', month: 'long', year: 'numeric' },
                )
              : 'N/A';

            await this.emailService.sendAccountDeletionReminderEmail({
              to: user.email,
              name,
              deleteNowLink,
              cancelLink,
              gracePeriodEndDate,
              language: lang,
            });

            logger.info(`📧 [DELETION] Reminder sent to user=${req.userId} (reminder #${req.reminderCount + 1})`);
          } catch (error) {
            logger.error(`❌ [DELETION] Failed to send reminder for request=${req.id}:`, error);
          }
        }
      }

      if (expiredRequests.length === 0 && reminderRequests.length === 0) {
        logger.debug('✅ [DELETION] No account deletion requests to process');
      }
    } catch (error) {
      logger.error('❌ [DELETION] Error processing account deletion requests:', error);
    }
  }

  /**
   * Obtenir les statistiques de maintenance
   */
  async getMaintenanceStats(): Promise<any> {
    try {
      const [onlineUsers, totalUsers, anonymousSessions, onlineAnonymous] = await Promise.all([
        this.prisma.user.count({
          where: { isOnline: true, isActive: true }
        }),
        this.prisma.user.count({
          where: { isActive: true }
        }),
        this.prisma.participant.count({
          where: { isActive: true, type: 'anonymous' }
        }),
        this.prisma.participant.count({
          where: { isOnline: true, isActive: true, type: 'anonymous' }
        })
      ]);

      const maintenanceActive = this.maintenanceInterval !== null;
      logger.info(`📊 Statistiques de maintenance - Maintenance active: ${maintenanceActive}, Utilisateurs en ligne: ${onlineUsers}/${totalUsers}, Anonymes en ligne: ${onlineAnonymous}/${anonymousSessions}`);

      return {
        onlineUsers,
        totalUsers,
        anonymousSessions,
        onlineAnonymous,
        offlineThresholdMinutes: this.OFFLINE_THRESHOLD_MINUTES,
        maintenanceActive
      };
    } catch (error) {
      logger.error('❌ Erreur lors de la récupération des statistiques de maintenance:', error);
      return null;
    }
  }
}
