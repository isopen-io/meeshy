import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import { logger } from '../utils/logger';
import { cleanupExpiredSessions } from './SessionService';
import { AffiliateTrackingService } from './AffiliateTrackingService';
import { EngagementQuotas } from './engagement/EngagementQuotas';
import { SignupActiveDaysRecorder } from './game/SignupActiveDays';
import { repairOrphanedMessageSenders } from './messaging/repairOrphanedMessageSenders';
import { eraseReactionsOfDeparting } from './reactions/departingReactions';
import { revokeShareLinkGuests, type GuestSocketRegistry } from '../socketio/revokeShareLinkGuests';
import type { DepartedMemberEphemeralState } from '../socketio/endConversationMembership';

/** Une empreinte de visiteur ne survit pas à la période de rotation de sa clé. */
const VISIT_BUCKET_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const ANONYMOUS_PARTICIPANT_TTL_MS = 24 * 60 * 60 * 1000;
/** Trois jours couvrent le jour courant de tous les fuseaux. */
const DAY_BUCKET_RETENTION_MS = 3 * 24 * 60 * 60 * 1000;

/**
 * La purge des compteurs quotidiens n'efface que si `ENGAGEMENT_DAY_PURGE_ENABLED` vaut exactement `true`. Désarmée
 * (production, en attendant le feu vert du porteur et une sauvegarde vérifiée), elle dit au journal ce qu'elle effacerait.
 */
export const engagementDayPurgeArmed = (env: Readonly<Record<string, string | undefined>> = process.env): boolean =>
  env.ENGAGEMENT_DAY_PURGE_ENABLED === 'true';

/**
 * Le balayage des données expirées du nettoyage journalier
 * (`MaintenanceService.cleanupExpiredData`, qui le délègue ici).
 *
 * Quatre étapes, chacune sous son propre `try/catch` : un Mongo indisponible sur
 * l'une ne doit pas empêcher les autres d'avoir lieu, ni faire échouer le
 * balayage journalier qui l'appelle.
 */
/**
 * Le vivant qu'une révocation d'invités éteint (sockets, appel, position) —
 * RÉSOLU à l'appel, jamais capturé : le manager Socket.IO naît après le
 * service de maintenance (même contrat que `ExpiredShareLinksCleanupService`).
 * Sans lui, la révocation reste entière en base et dans le cache ; seuls les
 * effets vivants manquent, et la porte de la reconnexion les rattrape.
 */
export type ShareLinkRevocationLive = {
  readonly resolveIO?: () => GuestSocketRegistry | null | undefined;
  readonly resolveManager?: () => DepartedMemberEphemeralState | null | undefined;
};

export async function cleanupExpiredData(prisma: PrismaClient, live: ShareLinkRevocationLive = {}): Promise<void> {
  try {
    const expiredBefore = new Date(Date.now() - ANONYMOUS_PARTICIPANT_TTL_MS);

    const expiredGuests = {
      type: 'anonymous',
      lastActiveAt: { lt: expiredBefore },
      // Un anonyme qui a ÉCRIT reste (#6501). `Message.sender` est une
      // relation REQUISE : le retirer rendait chacun de ses messages
      // orphelin, et UN orphelin suffit à faire rejeter par Prisma toute
      // lecture de la conversation — pour tous ses membres.
      sentMessages: { none: {} },
    } satisfies Prisma.ParticipantWhereInput;
    const guests = await prisma.participant.findMany({ where: expiredGuests, select: { id: true } });
    await eraseReactionsOfDeparting(prisma, guests.map(({ id }) => id));

    const expiredAnonymousSessions = await prisma.participant.deleteMany({ where: expiredGuests });

    if (expiredAnonymousSessions.count > 0) {
      logger.info(`🧹 ${expiredAnonymousSessions.count} sessions anonymes expirées supprimées`);
    }

    // Épargner n'est pas PROLONGER. Cette purge était la seule échéance d'une
    // session anonyme — l'authentification n'en lit aucune autre. L'anonyme
    // expiré qui a écrit garde sa ligne, donc ses messages gardent leur auteur,
    // mais sa session se termine comme `endGuestSession` la termine : une ligne
    // inactive est refusée à l'authentification et au rafraîchissement, et une
    // nouvelle entrée par lien émet un nouveau jeton, donc une nouvelle ligne.
    const endedWriterSessions = await prisma.participant.updateMany({
      where: {
        type: 'anonymous',
        isActive: true,
        lastActiveAt: { lt: expiredBefore },
        sentMessages: { some: {} },
      },
      data: { isActive: false, isOnline: false, leftAt: new Date() },
    });

    if (endedWriterSessions.count > 0) {
      logger.info(`🧹 ${endedWriterSessions.count} sessions anonymes expirées terminées (auteurs conservés, #6501)`);
    }

    // #10437 — un lien SUPPRIMÉ n'a plus d'échéance à opposer : les lectures
    // par route tiennent un lien introuvable pour ouvert, parce qu'un lien
    // retiré révoque ses invités. Supprimer un lien expiré sans terminer ses
    // invités leur RENDAIT l'accès au balayage suivant : ils sont donc
    // révoqués D'ABORD. (#10492 — la garde commune d'un invité refuse en plus
    // celui qui survit à son lien.)
    //
    // #10440 — révoqués par `revokeShareLinkGuests`, l'unité du balayage
    // horaire et des gestes de l'hôte, jamais par un `updateMany` appauvri qui
    // n'annonçait aucun départ, ne coupait ni socket, ni appel, ni position
    // vive, et laissait le cache d'appartenance autoriser l'écriture. LIEN PAR
    // LIEN : un lien dont la révocation échoue n'est pas supprimé (il reste
    // candidat au balayage suivant), sans retenir les autres. La suppression
    // relit l'échéance dans son `where` : un lien PROLONGÉ entre la lecture et
    // la suppression reste.
    const now = new Date();
    // `not: null` : un lien rendu permanent porte un `null` EXPLICITE, que `lt`
    // apparie sous MongoDB (#26469).
    const lapsed = { not: null, lt: now };
    const expiredLinkIds = (
      await prisma.conversationShareLink.findMany({
        where: { expiresAt: lapsed },
        select: { id: true },
      })
    ).map((link) => link.id);

    const io = live.resolveIO?.() ?? null;
    const manager = live.resolveManager?.() ?? null;
    const revokedLinkIds: string[] = [];
    let revokedGuests = 0;
    for (const shareLinkId of expiredLinkIds) {
      try {
        // #10443 — la RÉVOCATION relit l'échéance, comme la suppression : un
        // lien prolongé entre la lecture ci-dessus et ce tour garde ses
        // invités (et reste, faute d'entrer dans `revokedLinkIds`). Une
        // relecture qui échoue tombe dans le `catch` : lien conservé.
        const stillExpired = await prisma.conversationShareLink.findFirst({
          where: { id: shareLinkId, expiresAt: lapsed },
          select: { id: true },
        });
        if (!stillExpired) continue;
        const revoked = await revokeShareLinkGuests({ prisma, io, manager, shareLinkId, revokedAt: now });
        revokedGuests += revoked.length;
        revokedLinkIds.push(shareLinkId);
      } catch (error) {
        logger.warn('🧹 révocation des invités d’un lien expiré échouée — lien conservé (#10440)', {
          shareLinkId,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    if (revokedGuests > 0) {
      logger.info(`🧹 ${revokedGuests} invités de liens expirés révoqués (#10437, #10440)`);
    }

    if (revokedLinkIds.length > 0) {
      const expiredShareLinks = await prisma.conversationShareLink.deleteMany({
        where: { id: { in: revokedLinkIds }, expiresAt: lapsed },
      });

      if (expiredShareLinks.count > 0) {
        logger.info(`🧹 ${expiredShareLinks.count} liens de partage expirés supprimés`);
      }
    }
  } catch (error) {
    logger.error('❌ Erreur lors du nettoyage des données expirées:', error);
  }

  // Ce qu'un effaceur a DÉJÀ laissé — la purge ci-dessus avant #6501, un
  // nettoyage manuel, une migration — se répare ici, dans toutes les
  // conversations, avant qu'une lecture ne le rencontre.
  try {
    await repairOrphanedMessageSenders(prisma);
  } catch (error) {
    logger.error('❌ Erreur lors de la réparation des expéditeurs orphelins (#6501):', error);
  }

  // Invalider les `UserSession` dont l'échéance est dépassée (#5712) —
  // `cleanupExpiredSessions` existait déjà (filtre `expiresAt`, motif
  // `expired`) mais n'avait jusqu'ici AUCUN appelant de production. Mesuré :
  // 140 lignes expirées depuis jusqu'à six mois restaient `isValid: true`,
  // faussant toute lecture qui s'y fie (listing de sessions, `/auth/refresh`
  // dont le régime `sid` s'arrête à `isValid`) sans jamais accorder d'accès
  // — le chemin d'authentification filtre déjà `expiresAt` lui-même.
  try {
    const invalidated = await cleanupExpiredSessions();
    if (invalidated > 0) {
      logger.info(`🧹 ${invalidated} sessions expirées invalidées (#5712)`);
    }
  } catch (error) {
    logger.error('❌ Erreur lors de l\'invalidation des sessions expirées:', error);
  }

  // Les visites de parrainage expirées (#7742, conformité H-9) : l'index TTL les retire
  // côté base, cette purge double la garantie. Les lignes d'ancien format ne sont PAS
  // touchées ici (feu vert du porteur, après sauvegarde vérifiée).
  try {
    const visits = await AffiliateTrackingService.cleanupExpiredVisitSessions(prisma);
    if (visits.success && (visits.deletedCount ?? 0) > 0) {
      logger.info(`🧹 ${visits.deletedCount} visites de parrainage expirées supprimées`);
    }
  } catch (error) {
    logger.error('❌ Erreur lors de la purge des visites de parrainage:', error);
  }

  // Les empreintes des visiteurs non inscrits d'un lien (#9225, conformité H-6) : un seau
  // `visit:*` n'a plus d'objet une fois sa fenêtre de dédoublonnage passée (7 jours au plus,
  // la période de rotation de la clé de l'empreinte).
  try {
    const purged = await new EngagementQuotas(prisma as never).purgeVisitBuckets(VISIT_BUCKET_RETENTION_MS);
    if (purged > 0) logger.info(`🧹 ${purged} empreintes de visiteurs de lien purgées`);
  } catch (error) {
    logger.error('❌ Erreur lors de la purge des empreintes de visiteurs:', error);
  }

  try {
    const apply = engagementDayPurgeArmed();
    const stale = await new EngagementQuotas(prisma as never).purgeDayBuckets({ olderThanMs: DAY_BUCKET_RETENTION_MS, apply });
    if (stale > 0) logger.info(apply ? `🧹 ${stale} compteurs quotidiens de points purgés` : `🧹 ${stale} compteurs quotidiens de points à purger (purge désarmée)`);
  } catch (error) {
    logger.error('❌ Erreur lors de la purge des compteurs quotidiens:', error);
  }

  // Les jours d'activité des trente premiers jours (#20620) : un compte de plus de quatorze semaines n'est plus lu par
  // aucune semaine mesurée du retour classique, ses jours se vident.
  try {
    const emptied = await new SignupActiveDaysRecorder(prisma).purgeExpired();
    if (emptied > 0) logger.info(`🧹 ${emptied} comptes : jours d'activité des trente premiers jours vidés`);
  } catch (error) {
    logger.error('❌ Erreur lors du vidage des jours d’activité:', error);
  }
}
