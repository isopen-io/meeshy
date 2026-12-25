import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { apiPath } from '@meeshy/shared/api/prefix';
import { logError } from '../../utils/logger';
import { captureNowPlayingBefore, refreshNowPlayingAfter } from '../../services/nowPlaying/nowPlayingDeps';
import { captureDeviceStateBefore, refreshDeviceStateAfter } from '../../services/deviceState/deviceStateRelays';
import { captureSharedLocationBefore, forgetSharedLocationBefore, refreshSharedLocationAfter } from '../../services/sharedLocation/sharedLocationDeps';
import { rejudgeTogetherAfter } from '../../services/together/togetherDeps';
import { emitBlockedByMe, relationIoOf } from '../../socketio/relationEvents';
import {
  sendSuccess, sendUnauthorized, sendBadRequest, sendNotFound, sendInternalError,
} from '../../utils/response.js';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { isValidMongoId } from '@meeshy/shared/utils/conversation-helpers';
import type { AuthenticatedRequest } from '../users/types';
import { withMutationLog } from '../../utils/withMutationLog';
import { getCacheStore } from '../../services/CacheStore';
import { blockCacheKey } from '../../utils/block-cache';
import { invalidateSeparationAround } from '../../socketio/separatedRooms';
import { evictReadersFromPostRoomsTheyLost } from '../../socketio/postRoomAccess';
import { cancelAutoAcquaintanceOnBlock } from '../../services/relations/autoAcquaintance';
import { forgetBloodBundleBetween, withdrawMotionConsentBetween, withdrawRitualSharesBetween, withdrawUnwellConsentBetween, withdrawActivityConsentBetween } from '../../services/relations/ritualShareWithdrawal';
import { stopBringsAfterUserBlock } from '../bring';
import { cutTalkiesOnBlock, talkieCutDepsOf } from '../../services/talkie/talkieCut';
import { cutLiveLocationsOnBlock } from '../../services/liveLocation/liveLocationCut';
import { createCustomRateLimiter } from '../../utils/rate-limiter.js';
import { callerRateKey } from '../../utils/client-rate-key';
import { sendWithETag } from '../../utils/etag';
import { validatePagination } from '../../utils/pagination';

/** La page de blocages la plus large qu'un appelant puisse demander. */
export const LIMITE_MAX_BLOCAGES = 100;
const LIMITE_DEFAUT_BLOCAGES = 50;

/**
 * Adresses successeurs des trois alias historiques (#4164), servis depuis
 * `routes/users/blocking.ts` — jamais depuis ce fichier, qui ne porte que les
 * routes CANONIQUES. Site UNIQUE pour ne pas répéter le chemin dans trois
 * doc-comments qui pourraient diverger de celui-ci (#4274, critère 2 : une
 * route dépréciée doit dire PAR QUOI elle est remplacée). `item` prend l'id
 * RÉSOLU : le sursis doit pointer vers la ressource exacte, jamais vers un
 * gabarit `:userId` que le client ne peut pas suivre tel quel.
 */
export const BLOCKS_SUCCESSOR_PATH = {
  item: (userId: string): string => `${apiPath('/directory/blocks')}/${userId}`,
  list: apiPath('/directory/blocks'),
} as const;

/**
 * Ce qu'un blocage sert — le minimum pour dessiner une ligne de liste.
 *
 * Aucune présence : on ne sert pas l'état de connexion de quelqu'un qu'on a
 * bloqué, et la loi du 2026-08-25 le masquerait de toute façon.
 */
const PROJECTION_BLOQUE = {
  id: true,
  username: true,
  displayName: true,
  avatar: true,
} as const;

const blockedUserSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    username: { type: 'string' },
    displayName: { type: 'string', nullable: true },
    avatar: { type: 'string', nullable: true },
  },
} as const;

type Refus = { code: number; message: string };
type Resultat<T> = { valeur: T } | { refus: Refus };

function acteur(request: FastifyRequest): string | null {
  const ctx = (request as AuthenticatedRequest).authContext;
  return ctx?.isAuthenticated && ctx.registeredUser ? (ctx.userId ?? null) : null;
}

/**
 * Bloquer quelqu'un — une APPARTENANCE À UN ENSEMBLE, donc idempotente.
 *
 * ## Pourquoi le second appel ne rend plus 409
 *
 * `POST /users/:userId/block` modélisait une ACTION : bloquer deux fois rendait
 * `409 User is already blocked`. Or bloquer n'est pas un événement qu'on
 * empile, c'est un état qu'on pose — et l'état visé est atteint dans les deux
 * cas. Un 409 oblige alors chaque appelant à traiter comme une erreur ce qui
 * est un succès, et il le fait mal : la file d'attente hors ligne, qui rejoue
 * des mutations enregistrées avant une mise à jour, verrait échouer un blocage
 * DÉJÀ appliqué.
 *
 * `PUT` le dit dans son verbe. Le second appel rend le même corps et le même
 * code que le premier, et n'écrit pas — `dejaBloque` le distingue pour le
 * journal, jamais pour l'appelant.
 */
export async function bloquer(
  fastify: FastifyInstance,
  request: FastifyRequest,
  cibleId: string
): Promise<Resultat<{ message: string; blocked: true; dejaBloque: boolean }>> {
  const moi = acteur(request);
  if (!moi) return { refus: { code: 401, message: 'Authentication required' } };
  if (!isValidMongoId(cibleId)) return { refus: { code: 400, message: 'Invalid user ID format' } };
  if (moi === cibleId) return { refus: { code: 400, message: 'You cannot block yourself' } };

  const cible = await fastify.prisma.user.findUnique({ where: { id: cibleId }, select: { id: true } });
  if (!cible) return { refus: { code: 404, message: 'User not found' } };

  const courant = await fastify.prisma.user.findUnique({
    where: { id: moi },
    select: { blockedUserIds: true },
  });

  const dejaBloque = courant?.blockedUserIds.includes(cibleId) ?? false;
  // #13934 — ce que chacun voit de l'écoute de l'autre, capturé AVANT : seul qui voyait reçoit l'effacement.
  const ecoute = { prisma: fastify.prisma, io: relationIoOf(fastify), report: (error: unknown) => logError(fastify.log, '[BLOCKS] Now playing not cleared after block', error) };
  const ecouteAvant = dejaBloque ? new Map() : await captureNowPlayingBefore(ecoute, { userA: moi, userB: cibleId });
  // #14147 — de même pour la batterie.
  const batterie = { ...ecoute, report: (error: unknown) => logError(fastify.log, '[BLOCKS] Battery not cleared after block', error) };
  const batterieAvant = dejaBloque ? new Map() : await captureDeviceStateBefore(batterie, { userA: moi, userB: cibleId });
  // #16980 — de même pour la position partagée à l'autre.
  const position = { ...ecoute, report: (error: unknown) => logError(fastify.log, '[BLOCKS] Shared location not cleared after block', error) };
  const positionAvant = dejaBloque ? new Map() : await captureSharedLocationBefore(position, { userA: moi, userB: cibleId });

  if (!dejaBloque) {
    // Le `MutationLog` enregistre l'id de la CIBLE : un blocage ne produit
    // aucun enregistrement canonique, et cet id laisse un rejeu confirmer que
    // la même action a déjà été appliquée.
    await withMutationLog({
      request,
      fastify,
      userId: moi,
      kind: 'blockUser',
      replayCost: 'converges',
      op: async () => {
        await fastify.prisma.user.update({
          where: { id: moi },
          data: { blockedUserIds: { push: cibleId } },
        });
        /* #20236 — la séparation que les diffusions de commentaire gardent en
           cache vient de changer : sans ce rappel, le TEXTE d'un commentaire
           continuerait d'arriver en direct chez qui vient de bloquer, pendant
           toute la durée du TTL. C'est l'INVALIDATION qui tient la fraîcheur,
           pas le TTL — et ce site est l'un des DEUX seuls écrivains de
           `blockedUserIds` du dépôt (mesuré). */
        invalidateSeparationAround([moi, cibleId]);
        return { id: cibleId };
      },
      onDuplicate: async () => ({ id: cibleId }),
    });
  }

  // Le cache symétrique de la porte d'envoi de DM est invalidé même quand rien
  // n'a été écrit : une entrée `blocks:` chaude (jusqu'à 300 s) laisserait
  // passer les messages de la personne bloquée, et un second appel est
  // justement ce que fait quelqu'un dont le premier n'a « rien fait ».
  try { await getCacheStore().del(blockCacheKey(moi, cibleId)); } catch { /* best-effort */ }

  // Les cercles (#13932) : un blocage annule la Connaissance née toute seule.
  cancelAutoAcquaintanceOnBlock(fastify.prisma, { blockerId: moi, blockedId: cibleId });

  // Le Bring (#13936) : un Bring qui sonne entre les deux s'arrête, sans rien apprendre au bloqué.
  // Attendu (#23427) : la réponse au blocage ne part qu'une fois l'arrêt posé ; il ne rejette jamais.
  await stopBringsAfterUserBlock(fastify, moi, cibleId);
  // Le talkie (#13935) : une voix qui passe entre les deux est coupée, sans rien apprendre au bloqué.
  const couper = async () => cutTalkiesOnBlock(talkieCutDepsOf(), { blockerId: moi, blockedId: cibleId, scope: 'user' });
  couper().catch((error: unknown) => logError(fastify.log, '[BLOCKS] Talkie not cut after block', error));
  // La position en direct (#16794) : le partage en cours entre les deux s'éteint pour la paire, épingles comprises.
  const couperPosition = async () => cutLiveLocationsOnBlock({ blockerId: moi, blockedId: cibleId });
  couperPosition().catch((error: unknown) => logError(fastify.log, '[BLOCKS] Live location not cut after block', error));
  // L'écoute partagée (#13934) : ce que chacun voyait de l'écoute de l'autre s'efface.
  refreshNowPlayingAfter(ecoute, { userA: moi, userB: cibleId, before: ecouteAvant })
    .catch((error: unknown) => logError(fastify.log, '[BLOCKS] Now-playing not refreshed after block', error));
  // La batterie (#14147) : ce que chacun voyait de la batterie de l'autre s'efface.
  refreshDeviceStateAfter(batterie, { userA: moi, userB: cibleId, before: batterieAvant })
    .catch((error: unknown) => logError(fastify.log, '[BLOCKS] Battery not refreshed after block', error));
  // La position partagée (#16980) : ce que chacun voyait de la position de l'autre s'efface — et
  // chacun oublie d'abord ce qu'il en connaissait, trace et « Tu es où ? » compris (#24979).
  forgetSharedLocationBefore(position, { actorId: moi, otherId: cibleId })
    .then(() => refreshSharedLocationAfter(position, { userA: moi, userB: cibleId, before: positionAvant }))
    .catch((error: unknown) => logError(fastify.log, '[BLOCKS] Shared location not refreshed after block', error));
  // La séance « ensemble » (#17012) : rejugée, elle s'arrête chez les deux.
  const ensemble = { ...ecoute, report: (error: unknown) => logError(fastify.log, '[BLOCKS] Together not cut after block', error) };
  rejudgeTogetherAfter(ensemble, { userA: moi, userB: cibleId })
    .catch((error: unknown) => logError(fastify.log, '[BLOCKS] Together not cut after block', error));
  // #7416 — les salles de publication se rejugent pour les deux : celles dont l'audience lit le
  // lien (cercles) se ferment ; une publication PUBLIC reste ouverte, la séparation retient ses émissions.
  const salles = (error: unknown) => logError(fastify.log, '[BLOCKS] Post rooms not re-evaluated after block', error);
  evictReadersFromPostRoomsTheyLost({ io: fastify.socketIOHandler?.getManager?.()?.getIO(), prisma: fastify.prisma, report: salles }, [moi, cibleId])
    .catch(salles);
  // #14924 — un blocage coupe le lien : les partages du rituel s'éteignent, rejoué même sur un blocage déjà posé.
  // Après les coupures et sans retenir la réponse : une panne ici ne rend pas 500 sur un blocage écrit, et le rejeu la solde.
  try {
    await withdrawRitualSharesBetween(fastify.prisma, { actorId: moi, otherId: cibleId, at: new Date() });
    // #18742 — le mode de déplacement est traité comme la position : son accord stocké s'éteint aussi,
    // sans quoi le déblocage le rouvrirait sans geste à la personne qu'on vient de bloquer.
    await withdrawMotionConsentBetween(fastify.prisma, { actorId: moi, otherId: cibleId, at: new Date() });
    // #18749 — l'accord stocké « je ne me sens pas bien » s'éteint de même : le déblocage ne le rouvre pas sans geste.
    await withdrawUnwellConsentBetween(fastify.prisma, { actorId: moi, otherId: cibleId, at: new Date() });
    // #18750 — l'accord stocké des pas du jour aussi.
    await withdrawActivityConsentBetween(fastify.prisma, { actorId: moi, otherId: cibleId, at: new Date() });
    await forgetBloodBundleBetween(fastify.prisma, { actorId: moi, otherId: cibleId });
  } catch (error: unknown) {
    logError(fastify.log, '[BLOCKS] Ritual shares not withdrawn after block', error);
  }

  // #18910 — les notifications de l'autre quittent les deux listes, rejoué même sur un blocage déjà posé.
  // Côté bloqueur : tout, annoncé. Côté bloqué : le seul contenu du bloqueur, SANS rien lui annoncer
  // (une disparition en direct lui apprendrait le blocage). Best-effort : une panne ne défait pas le blocage. Hors
  // de la réponse : des années de notifications (50 lots de 1 000) ne retiennent pas le geste.
  const notifications = fastify.notificationService;
  if (notifications) {
    Promise.all([
      notifications.retractNotificationsFromActor(moi, cibleId),
      notifications.retractNotificationsFromActor(cibleId, moi, 'actor-content'),
    ]).catch((error: unknown) => logError(fastify.log, '[BLOCKS] Notifications not retracted after block', error));
  }

  // #19366 — mes autres appareils posent le blocage ; rejoué même sur un blocage déjà posé. Jamais au bloqué.
  emitBlockedByMe(ecoute.io, { actorId: moi, otherId: cibleId, blocked: true, at: new Date() });

  // `dejaBloque` remonte pour que l'ALIAS puisse rendre son 409 historique
  // SANS relire la ligne : un pré-contrôle chez l'appelant ajouterait une
  // troisième lecture avant les deux existantes. Il n'est pas déclaré au schéma
  // de la route canonique, donc il n'atteint aucun client par cette porte.
  return { valeur: { message: 'User blocked', blocked: true, dejaBloque } };
}

/** Débloquer — inchangé, y compris son 404 quand la personne n'est pas bloquée. */
export async function debloquer(
  fastify: FastifyInstance,
  request: FastifyRequest,
  cibleId: string
): Promise<Resultat<{ message: string }>> {
  const moi = acteur(request);
  if (!moi) return { refus: { code: 401, message: 'Authentication required' } };
  if (!isValidMongoId(cibleId)) return { refus: { code: 400, message: 'Invalid user ID format' } };

  const courant = await fastify.prisma.user.findUnique({
    where: { id: moi },
    select: { blockedUserIds: true },
  });

  if (!courant?.blockedUserIds.includes(cibleId)) {
    return { refus: { code: 404, message: 'User is not in your blocked list' } };
  }

  await withMutationLog({
    request,
    fastify,
    userId: moi,
    kind: 'unblockUser',
    replayCost: 'converges',
    op: async () => {
      await fastify.prisma.user.update({
        where: { id: moi },
        data: { blockedUserIds: { set: courant.blockedUserIds.filter((id) => id !== cibleId) } },
      });
      /* Jumeau du site de pose (#20236) : le retrait rouvre une audience, et
         une entrée chaude la garderait fermée. */
      invalidateSeparationAround([moi, cibleId]);
      return { id: cibleId };
    },
    onDuplicate: async () => ({ id: cibleId }),
  });

  try { await getCacheStore().del(blockCacheKey(moi, cibleId)); } catch { /* best-effort */ }

  // #16987 — la position partagée : si la loi rouvre l'accès, la dernière position revient
  // sans attendre l'envoi suivant ; un autre blocage ou un lien sous Ami ne rendent rien.
  const position = { prisma: fastify.prisma, io: relationIoOf(fastify), report: (error: unknown) => logError(fastify.log, '[BLOCKS] Shared location not refreshed after unblock', error) };
  refreshSharedLocationAfter(position, { userA: moi, userB: cibleId })
    .catch((error: unknown) => logError(fastify.log, '[BLOCKS] Shared location not refreshed after unblock', error));
  // #19366 — mes autres appareils retirent le blocage. Jamais au débloqué.
  emitBlockedByMe(position.io, { actorId: moi, otherId: cibleId, blocked: false, at: new Date() });

  return { valeur: { message: 'User unblocked' } };
}

export type PageDeBlocages = {
  readonly items: ReadonlyArray<{ id: string; username: string; displayName: string | null; avatar: string | null }>;
  readonly hasMore: boolean;
  readonly nextCursor: string | null;
  readonly limit: number;
};

/**
 * La liste des personnes bloquées, BORNÉE.
 *
 * Elle ne l'était par rien : ni page, ni curseur, ni plafond. Un compte qui a
 * beaucoup bloqué rapatriait tout, à chaque ouverture de l'écran.
 *
 * Le curseur est l'identifiant, et l'ordre est celui des identifiants — pas
 * celui du tableau `blockedUserIds`, dont l'ordre est celui des `push`
 * successifs et qui CHANGE quand on débloque quelqu'un (le filtre reconstruit
 * le tableau). Un curseur adossé à un ordre instable saute des lignes.
 */
export async function listerBloques(
  fastify: FastifyInstance,
  request: FastifyRequest,
  options: { cursor?: string; limit?: string }
): Promise<Resultat<PageDeBlocages>> {
  const moi = acteur(request);
  if (!moi) return { refus: { code: 401, message: 'Authentication required' } };

  // Le décodage passe par le SITE UNIQUE (`validatePagination`) — un cliquet du
  // dépôt interdit tout `Number()`/`parseInt` de pagination écrit à la main.
  //
  // Il RABOTE au lieu de refuser, et cette route veut refuser : un `limit=500`
  // silencieusement ramené à 100 ment sur ce qu'il a servi, et le client
  // paginerait sur une taille qu'il ne connaît pas. Le refus se dérive donc du
  // décodage, sans le réécrire — si la valeur rendue n'est pas EXACTEMENT celle
  // demandée, la demande était hors bornes (ou n'était pas un nombre).
  const { limit: demande } = validatePagination('0', options.limit, {
    defaultLimit: LIMITE_DEFAUT_BLOCAGES,
    maxLimit: LIMITE_MAX_BLOCAGES,
  });

  if (options.limit !== undefined && String(demande) !== options.limit.trim()) {
    return { refus: { code: 400, message: `limit must be an integer between 1 and ${LIMITE_MAX_BLOCAGES}` } };
  }

  const courant = await fastify.prisma.user.findUnique({
    where: { id: moi },
    select: { blockedUserIds: true },
  });

  const tous = [...(courant?.blockedUserIds ?? [])].sort();
  const depart = options.cursor ? tous.findIndex((id) => id > options.cursor!) : 0;

  if (tous.length === 0 || depart === -1) {
    return { valeur: { items: [], hasMore: false, nextCursor: null, limit: demande } };
  }

  const page = tous.slice(depart, depart + demande);
  const hasMore = depart + demande < tous.length;

  const lignes = await fastify.prisma.user.findMany({
    where: { id: { in: page } },
    select: PROJECTION_BLOQUE,
    orderBy: { id: 'asc' },
  });

  return {
    valeur: {
      items: lignes,
      hasMore,
      // Le curseur nomme la dernière ligne DEMANDÉE, pas la dernière SERVIE :
      // un compte supprimé disparaît de `findMany` sans disparaître du tableau,
      // et prendre la dernière ligne servie ferait boucler la pagination sur
      // lui à l'infini.
      nextCursor: hasMore ? page[page.length - 1] : null,
      limit: demande,
    },
  };
}

function repondre<T>(reply: FastifyReply, resultat: Resultat<T>): FastifyReply | unknown {
  if ('valeur' in resultat) return sendSuccess(reply, resultat.valeur);
  const { code, message } = resultat.refus;
  if (code === 401) return sendUnauthorized(reply, message);
  if (code === 400) return sendBadRequest(reply, message);
  return sendNotFound(reply, message);
}

// Un ALIAS D'EXPORT, pas une route : `routes/users/blocking.ts` rend ses refus
// par cette fonction. #4274 avait pris cette ligne pour l'alias HTTP du
// blocage — les trois vraies adresses en sursis sont là-bas, pas ici.
export { repondre as repondreBlocage };

/**
 * `/directory/blocks` — le blocage comme un ENSEMBLE (S3).
 *
 * `PUT` pose l'appartenance, `DELETE` la retire, `GET` la liste. Ce sont les
 * adresses CANONIQUES : aucune n'est dépréciée, aucune ne porte d'annonce.
 *
 * Les trois anciennes adresses restent servies en alias — `POST/DELETE
 * /users/:userId/block` et `GET /users/me/blocked-users`, dans
 * `routes/users/blocking.ts` — parce que la file d'attente hors ligne rejoue
 * des mutations enregistrées AVANT une mise à jour, et qu'un alias qui
 * disparaît fait échouer un blocage que l'utilisateur croit posé. Ce sont
 * ELLES qui doivent annoncer leur sursis (#4274) ; elles ne le font pas encore,
 * et la garde `alias-deprecation-headers-guard` les nomme comme dette.
 */
export async function directoryBlocksRoutes(fastify: FastifyInstance) {
  const parEcrivain = createCustomRateLimiter(
    {
      max: 30,
      windowMs: 60 * 1000,
      keyPrefix: 'dir:blocks:write:u',
      message: 'Trop de modifications de blocage. Veuillez patienter une minute.',
      keyGenerator: callerRateKey,
    },
    fastify.redis ?? undefined
  );

  const paramsCible = {
    type: 'object',
    required: ['userId'],
    properties: { userId: { type: 'string', description: 'ID of the user (MongoDB ObjectId)' } },
  } as const;

  fastify.put<{ Params: { userId: string } }>('/blocks/:userId', {
    onRequest: [fastify.authenticate],
    preHandler: [parEcrivain.middleware()],
    schema: {
      description: 'Block a user. Idempotent — a second call returns the same state and the same status.',
      tags: ['directory'],
      summary: 'Block a user',
      params: paramsCible,
      response: {
        200: {
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: {
              type: 'object',
              properties: {
                message: { type: 'string', example: 'User blocked' },
                blocked: { type: 'boolean', example: true },
              },
            },
          },
        },
        400: errorResponseSchema,
        401: errorResponseSchema,
        404: errorResponseSchema,
        429: errorResponseSchema,
        500: errorResponseSchema,
      },
      security: [{ bearerAuth: [] }],
    },
  }, async (request: FastifyRequest<{ Params: { userId: string } }>, reply: FastifyReply) => {
    try {
      return repondre(reply, await bloquer(fastify, request, request.params.userId));
    } catch (error) {
      logError(fastify.log, '[BLOCKS] Error blocking user', error);
      return sendInternalError(reply, 'Failed to block user');
    }
  });

  fastify.delete<{ Params: { userId: string } }>('/blocks/:userId', {
    onRequest: [fastify.authenticate],
    preHandler: [parEcrivain.middleware()],
    schema: {
      description: 'Unblock a user.',
      tags: ['directory'],
      summary: 'Unblock a user',
      params: paramsCible,
      response: {
        200: {
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: {
              type: 'object',
              properties: { message: { type: 'string', example: 'User unblocked' } },
            },
          },
        },
        400: errorResponseSchema,
        401: errorResponseSchema,
        404: errorResponseSchema,
        429: errorResponseSchema,
        500: errorResponseSchema,
      },
      security: [{ bearerAuth: [] }],
    },
  }, async (request: FastifyRequest<{ Params: { userId: string } }>, reply: FastifyReply) => {
    try {
      return repondre(reply, await debloquer(fastify, request, request.params.userId));
    } catch (error) {
      logError(fastify.log, '[BLOCKS] Error unblocking user', error);
      return sendInternalError(reply, 'Failed to unblock user');
    }
  });

  fastify.get<{ Querystring: { cursor?: string; limit?: string } }>('/blocks', {
    onRequest: [fastify.authenticate],
    schema: {
      description: 'List blocked users. Bounded page, cursor on the user id, conditional GET.',
      tags: ['directory'],
      summary: 'List blocked users',
      querystring: {
        type: 'object',
        properties: {
          cursor: { type: 'string', description: 'Id of the last row of the previous page' },
          limit: { type: 'string', description: `1..${LIMITE_MAX_BLOCAGES}` },
        },
      },
      response: {
        200: {
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: { type: 'array', items: blockedUserSchema },
            pagination: {
              type: 'object',
              properties: {
                hasMore: { type: 'boolean' },
                nextCursor: { type: 'string', nullable: true },
                limit: { type: 'number' },
              },
            },
          },
        },
        400: errorResponseSchema,
        401: errorResponseSchema,
        500: errorResponseSchema,
      },
      security: [{ bearerAuth: [] }],
    },
  }, async (request: FastifyRequest<{ Querystring: { cursor?: string; limit?: string } }>, reply: FastifyReply) => {
    try {
      const resultat = await listerBloques(fastify, request, request.query);
      if ('refus' in resultat) return repondre(reply, resultat);

      const { items, ...pagination } = resultat.valeur;
      const charge = { success: true, data: items, pagination };

      // `sendWithETag` pose `private, no-cache` : la liste se revalide toujours
      // — c'est une donnée qui change sous la main de son propriétaire — et le
      // 304 fait de cette revalidation un aller-retour SANS corps.
      if (sendWithETag(request, reply, charge)) return reply;

      return sendSuccess(reply, items, { pagination } as never);
    } catch (error) {
      logError(fastify.log, '[BLOCKS] Error listing blocked users', error);
      return sendInternalError(reply, 'Failed to fetch blocked users');
    }
  });
}
