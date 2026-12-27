/**
 * CE QUE L'ALERTE DE PROXIMITÉ LAISSE DERRIÈRE ELLE (#20542) — site unique. La notification
 * `blood_proximity` (#20540) est une COPIE persistée de « X est tout près, à 500 m » : sans retrait,
 * elle survivait à l'effacement de l'historique, au retrait du consentement de X et à sa propre
 * échéance, au-delà des 30 jours des points.
 *
 * Quatre gestes l'effacent, tous ici :
 * - `everywhere` — X efface son historique : toute alerte qui NOMME X, chez tous ses Sangs, et toute
 *   alerte de SA cloche (« Y est tout près » dit aussi où X était) ;
 * - `named` — X entre en fantôme global (#20697) : toute alerte qui NOMME X, chez tous ses Sangs SAUF
 *   ceux qui tiennent le verrou (`except`, #25222 : le fantôme ne leur cache rien) ; sa propre cloche
 *   reste (elle dit où sont les autres, pas où il est) ;
 * - `at` — X retire `location.proximity` à Y, par le réglage ou parce que le lien tombe sous le Sang
 *   (`withdrawRitualSharesBetween`), se cache de Y (fantôme ciblé), perd un accord d'équipe hors rituel
 *   (`withdrawSharesTheLinkDoesNotOpen`), confirme le rituel du Sang en refusant la proximité
 *   (`writeConsents`, #23353), ou Y coupe la réception de sa position (#20697) : les alertes
 *   qui nomment X chez Y, et elles seules ;
 * - l'ÉCHÉANCE (2 h) : l'index TTL partiel de `2026-11-27-notification-blood-proximity-ttl.mongodb.js`
 *   la tient une fois posé ; d'ici là, et partout où il ne l'est pas, `purgeExpiredBloodProximityNotices`
 *   balaie toutes les heures les lignes échues (tâche armée par `BLOOD_LOCATION_ENABLED`).
 *
 * Les lignes retirées sont SUPPRIMÉES puis ANNONCÉES (`notification:deleted` sur les appareils du
 * lecteur, révocation push sinon) par `retractedNotificationOf`, le site unique qui lit
 * `delivery.pushSent`, par `retractNotificationsMatching` — le geste « filtre puis retrait » que partagent
 * les alertes de paire (#23359) : la copie quitte aussi l'écran du lecteur. Une panne de la base LÈVE — le
 * geste qui l'appelle répond en erreur et le rejeu le solde ; une panne de l'annonce, non.
 */
import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import { BLOOD_PROXIMITY_NOTIFICATION_TYPE } from '@meeshy/shared/types/blood-location';
import { getSharedNotificationService } from '../notifications/notification-service-registry';
import type { RetractedNotification } from '../notifications/retractedNotifications';
import { retractNotificationsMatching } from '../notifications/retractNotificationsMatching';

export type BloodProximityRetraction =
  | { readonly kind: 'everywhere'; readonly ownerId: string }
  | {
      readonly kind: 'named';
      readonly ownerId: string;
      /** Les lecteurs chez qui l'alerte reste : ceux que le fantôme global n'atteint pas (#25222). */
      readonly except?: readonly string[];
    }
  | {
      readonly kind: 'at';
      readonly ownerId: string;
      readonly readerId: string;
      /**
       * La ligne que l'alerte vient d'écrire (#20689) : son push part sans être attendu, donc il est
       * révoqué sans lire `pushSent` — et annoncé même si un autre retrait l'a déjà supprimée.
       */
      readonly writtenId?: string;
    };

export type BloodProximityRetractionAnnouncer = {
  readonly announceNotificationsRetracted: (rows: readonly RetractedNotification[]) => Promise<void>;
};

const writtenOf = (scope: BloodProximityRetraction): { readonly id: string; readonly userId: string } | undefined =>
  scope.kind === 'at' && scope.writtenId ? { id: scope.writtenId, userId: scope.readerId } : undefined;

const keptReaders = (except: readonly string[]): Prisma.InputJsonObject =>
  except.length === 0 ? {} : { userId: { $nin: except.map((readerId) => ({ $oid: readerId })) } };

export function bloodProximityRetractionFilter(scope: BloodProximityRetraction): Prisma.InputJsonObject {
  const type = BLOOD_PROXIMITY_NOTIFICATION_TYPE;
  if (scope.kind === 'at') return { type, userId: { $oid: scope.readerId }, 'actor.id': scope.ownerId };
  if (scope.kind === 'named') return { type, 'actor.id': scope.ownerId, ...keptReaders(scope.except ?? []) };
  return { type, $or: [{ 'actor.id': scope.ownerId }, { userId: { $oid: scope.ownerId } }] };
}

/** Supprime puis annonce, par le geste partagé (#23359) ; rend le nombre de lignes retirées. Une panne de la base LÈVE. */
export function retractBloodProximityNotices(
  prisma: Pick<PrismaClient, 'notification'>,
  announcer: BloodProximityRetractionAnnouncer | null,
  scope: BloodProximityRetraction,
): Promise<number> {
  const written = writtenOf(scope);
  return retractNotificationsMatching(prisma, announcer, { filter: bloodProximityRetractionFilter(scope), ...(written ? { written } : {}) });
}

/** Le retrait câblé au service de notifications partagé (absent : les lignes partent sans annonce). */
export function bloodProximityRetractorOf(prisma: Pick<PrismaClient, 'notification'>): (scope: BloodProximityRetraction) => Promise<number> {
  return (scope) => retractBloodProximityNotices(prisma, getSharedNotificationService() ?? null, scope);
}

/** Les alertes échues : leur ligne part, sans annonce (la lecture les masque déjà). Rend combien. */
export async function purgeExpiredBloodProximityNotices(prisma: Pick<PrismaClient, 'notification'>, now: Date): Promise<number> {
  const { count } = await prisma.notification.deleteMany({
    where: { type: BLOOD_PROXIMITY_NOTIFICATION_TYPE, expiresAt: { not: null, lt: now } },
  });
  return count;
}
