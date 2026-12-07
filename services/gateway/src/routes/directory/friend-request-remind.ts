import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  FRIEND_REQUEST_REMIND_EXHAUSTED,
  FRIEND_REQUEST_REMIND_TOO_SOON,
  friendRequestRemindCount,
  friendRequestRemindWindow,
  type FriendRequestRemindWindow,
} from '@meeshy/shared/utils/friend-request-remind';
import { logWarn } from '../../utils/logger';
import { getBlockedUserIdsAmong } from '../../utils/blocking';
import { isRecordNotFound } from './friend-request-answer';
import { INCLUDE_PARTIES, servirParties, type Refus, type Resultat } from './friend-request-parties';

const IDENTIFIANT = /^[0-9a-f]{24}$/i;

/**
 * Un 404 pour TOUTES les raisons de ne pas trouver — inexistante, pas à cet acteur, acceptée, ou entre deux comptes
 * qui se sont bloqués : la même réponse que les autres gestes de la famille (`repondreDemande`), qui ne dit pas à un
 * inconnu qu'une demande existe entre deux tiers.
 */
const INTROUVABLE: Refus = { code: 404, message: 'Demande d\'ami non trouvee' };

/** La course perdue contre une autre relance dont la loi ne dit pas encore le refus : rien n'a été écrit. */
const CONCURRENTE: Refus = { code: 409, message: 'Cette demande vient d\'etre relancee' };

/**
 * Le refus que la loi prononce, tel que la route le sert : `nextRemindAt` à la RACINE de la réponse — la date à
 * laquelle le geste redevient possible, `null` au plafond.
 */
function refusDe(fenetre: FriendRequestRemindWindow): Refus {
  if (fenetre.refusal === 'exhausted') {
    return {
      code: 409,
      message: 'Cette demande a deja ete relancee autant de fois que possible',
      codeMetier: FRIEND_REQUEST_REMIND_EXHAUSTED,
      details: { nextRemindAt: null },
    };
  }
  return {
    code: 409,
    message: 'Cette demande a ete envoyee ou relancee il y a trop peu de temps',
    codeMetier: FRIEND_REQUEST_REMIND_TOO_SOON,
    details: { nextRemindAt: fenetre.nextRemindAt?.toISOString() ?? null },
  };
}

type LigneRelancable = {
  readonly id: string;
  readonly senderId: string;
  readonly receiverId: string;
  readonly status: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly remindedAt?: Date | null;
  readonly remindCount?: number | null;
};

const fenetreDe = (ligne: LigneRelancable, now: Date): FriendRequestRemindWindow =>
  friendRequestRemindWindow({ sentAt: ligne.createdAt, remindedAt: ligne.remindedAt, remindCount: ligne.remindCount, now });

/**
 * Le compte de relances tel qu'il est EN BASE quand la loi le lit `faites` — zéro couvre le champ absent des lignes
 * d'avant la relance, que Prisma ne confond avec `null` qu'à la lecture (un filtre les sépare).
 */
const memeCompte = (faites: number): Record<string, unknown> =>
  faites === 0 ? { OR: [{ remindCount: 0 }, { remindCount: null }, { remindCount: { isSet: false } }] } : { remindCount: faites };

/**
 * RELANCER une demande d'ami (#22743, vue Amis v3 — O1, S1).
 *
 * Le geste appartient à l'ÉMETTEUR d'une demande qu'il lit « en attente ». La règle — 24 h après le dernier envoi,
 * trois relances au plus — est la loi partagée (`friend-request-remind`) ; ce module ne fait que l'appliquer.
 *
 * ## Ce qu'une relance fait
 *
 * - Elle ÉCRIT `remindedAt` et `remindCount` sous la condition que le compte n'ait pas bougé : deux relances parties
 *   ensemble n'en écrivent qu'une, et la perdante reçoit le refus de la loi, avec `nextRemindAt`.
 * - Elle PRÉVIENT de nouveau le destinataire par le circuit de la demande, sans rien lui inventer : l'ancienne
 *   notification est retirée, une notification neuve (non lue, poussée) la remplace, et `friend-request:new` repart
 *   — les trois clients y rechargent déjà leurs demandes reçues. La demande y porte `remindedAt` : c'est la date à
 *   laquelle elle remonte dans « À répondre » (`friendRequestSurfacedAt`).
 * - Si l'annonce échoue, la relance est DÉFAITE : un geste compté sans que personne n'ait été prévenu serait une
 *   relance perdue pour l'émetteur.
 *
 * ## Ce qu'elle ne dit pas (RG-07)
 *
 * Une demande REFUSÉE se lit « en attente » chez son émetteur. La relancer rend donc la MÊME réponse qu'une demande
 * qui attend — le compte monte, la date avance — et ne prévient PERSONNE : celui qui a refusé n'est pas dérangé, et
 * l'émetteur n'apprend pas le refus. De même un destinataire qui a désactivé son compte n'est pas prévenu.
 */
export async function relancerDemande(
  fastify: FastifyInstance,
  request: FastifyRequest,
  params: { acteurId: string; demandeId: string; now?: Date }
): Promise<Resultat<Record<string, unknown>>> {
  const { acteurId, demandeId } = params;
  const now = params.now ?? new Date();

  if (!IDENTIFIANT.test(demandeId)) return { refus: INTROUVABLE };

  const lire = () => fastify.prisma.friendRequest.findUnique({ where: { id: demandeId }, include: INCLUDE_PARTIES });
  const relancable = (ligne: LigneRelancable | null): ligne is LigneRelancable =>
    ligne !== null && ligne.senderId === acteurId && (ligne.status === 'pending' || ligne.status === 'rejected');

  const demande: LigneRelancable | null = await lire();
  if (!relancable(demande)) return { refus: INTROUVABLE };

  // Deux comptes qui se sont bloqués ne se lisent plus : la demande a quitté la liste de l'émetteur, elle ne se
  // relance pas davantage.
  if ((await getBlockedUserIdsAmong(fastify.prisma, acteurId, [demande.receiverId])).has(demande.receiverId)) {
    return { refus: INTROUVABLE };
  }

  const fenetre = fenetreDe(demande, now);
  if (!fenetre.canRemind) return { refus: refusDe(fenetre) };

  const faites = friendRequestRemindCount(demande.remindCount);
  const enAttente = demande.status === 'pending';

  let relancee: Record<string, unknown>;
  try {
    relancee = await fastify.prisma.friendRequest.update({
      where: { id: demande.id, senderId: acteurId, status: demande.status, ...memeCompte(faites) },
      // `updatedAt` est posé à la main : une demande en attente porte la date de sa relance, une demande refusée
      // garde la sienne — `servirParties` sert à l'émetteur la même date dans les deux cas.
      data: { remindedAt: now, remindCount: faites + 1, updatedAt: enAttente ? now : demande.updatedAt },
      include: INCLUDE_PARTIES,
    }) as unknown as Record<string, unknown>;
  } catch (error) {
    if (!isRecordNotFound(error)) throw error;
    const relue: LigneRelancable | null = await lire();
    if (!relancable(relue)) return { refus: INTROUVABLE };
    const apres = fenetreDe(relue, now);
    return { refus: apres.canRemind ? CONCURRENTE : refusDe(apres) };
  }

  if (enAttente && (await destinataireJoignable(fastify, demande.receiverId))) {
    try {
      await annoncerRelance(fastify, demande);
    } catch (error) {
      await fastify.prisma.friendRequest.update({
        where: { id: demande.id, remindCount: faites + 1 },
        data: { remindedAt: demande.remindedAt ?? null, remindCount: faites, updatedAt: demande.updatedAt },
      }).catch((echec: unknown) => logWarn(fastify.log, '[friend-requests] remind not undone after a failed announcement', echec));
      throw error;
    }
  }

  const [servie] = await servirParties(fastify, request, [relancee]);
  return { valeur: servie };
}

/** Un compte désactivé ne reçoit pas d'annonce — la même garde que l'envoi d'une demande. */
async function destinataireJoignable(fastify: FastifyInstance, receveurId: string): Promise<boolean> {
  const receveur = await fastify.prisma.user.findUnique({ where: { id: receveurId }, select: { id: true, deactivatedAt: true } });
  return receveur !== null && !receveur.deactivatedAt;
}

/**
 * Le circuit de la demande, rejoué : la notification d'origine (lue ou non) est retirée pour que la cloche n'en
 * empile pas quatre, puis une notification neuve est créée — c'est elle qui pousse — et `friend-request:new` repart.
 * Le retrait est au mieux : s'il échoue, le destinataire garde deux notifications, ce qui vaut mieux qu'aucune.
 */
async function annoncerRelance(fastify: FastifyInstance, demande: LigneRelancable): Promise<void> {
  const notifications = fastify.notificationService;
  if (!notifications) return;

  try {
    await notifications.retractFriendRequestNotifications(demande.receiverId, demande.id);
  } catch (error) {
    logWarn(fastify.log, '[friend-requests] previous notification not retracted before a remind', error);
  }
  await notifications.createFriendRequestNotification({
    recipientUserId: demande.receiverId,
    requesterId: demande.senderId,
    friendRequestId: demande.id,
  });
  notifications.emitFriendRequestNew({
    receiverId: demande.receiverId,
    friendRequestId: demande.id,
    senderId: demande.senderId,
  });
}
