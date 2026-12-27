import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import { logError } from '../../utils/logger';
import {
  sendSuccess, sendBadRequest, sendNotFound, sendConflict, sendInternalError, sendGone, sendError,
} from '../../utils/response';
import { appVersionFloorPreHandler } from '../../middleware/app-version-floor';
import { errorResponseSchema, friendRequestSchema, userMinimalSchema } from '@meeshy/shared/types/api-schemas';
import { createCustomRateLimiter, type RateLimiter } from '../../utils/rate-limiter.js';
import { callerRateKey } from '../../utils/client-rate-key';
import { consumeBudget } from '../../utils/redis-budget';
import { sendWithETag } from '../../utils/etag';
import { MutationResultGone } from '../../utils/withMutationLog';
import {
  envoyerDemande, repondreDemande, listerDemandes, relancerDemande,
  ACTIONS, LIMITE_MAX_DEMANDES,
  type ActionDemande, type DirectionDemande, type Resultat,
} from './friend-requests-core';
import { GLORY_RANKS } from '@meeshy/shared/utils/game/glory';
import { LEVEL_TIER_KEYS } from '@meeshy/shared/utils/game/levels';

/**
 * Le budget quotidien d'envois — distinct du débit par minute.
 *
 * C'est lui qui sépare une sociabilité d'un spam : vingt envois par minute
 * suffisent à qui parcourt une liste de suggestions, et permettraient pourtant
 * d'arroser vingt-huit mille personnes en une journée. CHAQUE envoi pousse une
 * notification, et pour beaucoup un e-mail.
 */
export const BUDGET_ENVOIS_PAR_JOUR = 100;
const FENETRE_BUDGET_SECONDES = 24 * 60 * 60;

/**
 * La partie d'une demande, PRÉSENCE COMPRISE — déclarée ICI, pas dans le schéma
 * partagé.
 *
 * `userMinimalSchema` déclare `isOnline` et TAIT `lastActiveAt` ;
 * fast-json-stringify supprime donc la seconde colonne, celle sur laquelle les
 * trois clients trient (`FriendListAggregator`, `sortContacts`). L'élargir
 * globalement pousserait `lastActiveAt` sur les dizaines de réponses qui
 * emploient ce schéma partagé — dont plusieurs chargent la colonne sans passer
 * par la loi de visibilité : un champ déclaré est un champ SERVI, et la règle du
 * dépôt est de décider de sa visibilité dans le lot qui le rend visible. Le
 * grain juste est donc LOCAL, pour les deux routes de ce fichier, qui gatent à
 * la source (`servirParties`).
 */
/**
 * LE JEU D'UN AMI, EN COMPACT (#22743) — le miroir JSON de `friendGameCompactSchema` (`@meeshy/shared/types/game`),
 * que le témoin de la route confronte à la réponse sérialisée. Servi sur `include=game`, à l'AMI du lecteur, là où
 * sa visibilité de jeu l'ouvre : sinon la clé `game` est absente.
 */
export const jeuCompactSchema = {
  type: 'object',
  description: 'Compact game block of a friend — present only when the member opens their rank to this reader (same rule as GET /users/:userId/game)',
  required: ['level', 'tier', 'rank', 'division', 'mythicSeat'],
  properties: {
    level: { type: 'integer', minimum: 1, description: 'Level on the open ladder (standing.ladder.level)' },
    tier: { type: 'string', enum: [...LEVEL_TIER_KEYS], description: 'Tier of that level (standing.ladder.tier)' },
    rank: { type: 'string', enum: [...GLORY_RANKS.map((rank) => rank.key), 'mythe'], description: 'Glory rank' },
    division: { type: 'integer', nullable: true, enum: [5, 4, 3, 2, 1, null], description: 'V (5) to I (1) — null for Mythe' },
    mythicSeat: {
      type: 'object',
      nullable: true,
      description: 'Seat among the Mythe and its edition — null outside the Mythe',
      required: ['number', 'edition'],
      properties: { number: { type: 'integer' }, edition: { type: 'integer' } },
    },
    glory: { type: 'integer', minimum: 0, description: 'Total Glory — served to Close and above only, absent otherwise' },
  },
} as const;

const partieAvecPresenceSchema = {
  ...userMinimalSchema,
  properties: {
    ...userMinimalSchema.properties,
    // #22743 — posés par `servirParties` sur l'AMI du lecteur (l'autre partie d'une demande acceptée), jamais ailleurs.
    friendsSince: {
      type: 'string',
      format: 'date-time',
      description: 'Since when the caller and this person are friends — only on the other party of an accepted request',
    },
    game: jeuCompactSchema,
    firstName: { type: 'string', nullable: true, description: 'Given name' },
    lastName: { type: 'string', nullable: true, description: 'Family name' },
    contactName: { type: 'string', nullable: true, description: 'The name the CALLER gives this person (address book at reconciliation, or chosen since) — null: show the profile name (#21416)' },
    lastActiveAt: {
      type: 'string',
      format: 'date-time',
      nullable: true,
      description: 'Last activity — served only when the presence law allows it',
    },
  },
} as const;

/**
 * Une demande dont les deux parties portent leur présence GATÉE — EXPORTÉE
 * (#4283) pour que `routes/friends.ts` la RÉUTILISE au lieu de servir la forme
 * NUE de `friendRequestSchema`.
 *
 * ## Ce que la forme nue coûtait sur l'alias
 *
 * `lastActiveAt` est chargée par `PROJECTION_PARTIE` et gardée par la loi de
 * présence dans `servirParties` — le MÊME cœur que `routes/friends.ts` appelle
 * (`envoyerDemande`, `repondreDemande`). Avant #4283, l'alias déclarait
 * `data: friendRequestSchema`, qui ne redéclare PAS `lastActiveAt` en local :
 * le champ était donc CALCULÉ, gardé par la loi, et supprimé par le SCHÉMA —
 * pas une fuite, mais tout aussi cassant, sur les DEUX routes que l'app iOS
 * appelle encore par cette adresse (`FriendService.receivedRequests` /
 * `.sentRequests`, qui n'ont pas basculé vers `/directory/friend-requests` —
 * leur commentaire le dit : « La bascule appartient aux hôtes, un par un »).
 * `FriendListAggregator` (iOS) et son port Kotlin trient la liste de contacts
 * sur `isOnline` PUIS `lastActiveAt` : ces deux GET rendaient donc un ordre de
 * dictionnaire, jamais un ordre de présence.
 */
export const demandeAvecPresenceSchema = {
  ...friendRequestSchema,
  properties: {
    ...friendRequestSchema.properties,
    targetLevel: {
      type: 'string',
      nullable: true,
      enum: ['ACQUAINTANCE', 'FRIEND', 'CLOSE', 'BLOOD', null],
      description: 'The relation level the request aims at — null reads FRIEND (rows older than the circles)',
    },
    // #19361 — servis au seul DESTINATAIRE (`servirMot`) ; `message` reste l'original.
    messageOriginalLanguage: {
      type: 'string',
      nullable: true,
      description: 'Language detected for `message` when sent — served to the receiver only',
    },
    messageTranslation: {
      type: 'object',
      nullable: true,
      description: 'The `message` in the reader\'s Prism (ranks 1→4) — null: show the original. Receiver only',
      properties: {
        language: { type: 'string' },
        text: { type: 'string' },
      },
      required: ['language', 'text'],
    },
    // #22743 — la relance, telle que chacun la lit (`servirRelance`) : les trois clés à l'émetteur d'une demande
    // en attente, `remindedAt` seul à son destinataire, aucune ailleurs.
    remindedAt: {
      type: 'string',
      format: 'date-time',
      nullable: true,
      description: 'Last reminder — null: never reminded. Pending requests only (sender and receiver)',
    },
    remindCount: { type: 'integer', minimum: 0, description: 'Reminders already sent — sender of a pending request only' },
    nextRemindAt: {
      type: 'string',
      format: 'date-time',
      nullable: true,
      description: 'When the sender may remind again — null: the cap is reached. Sender of a pending request only',
    },
    sender: { ...partieAvecPresenceSchema, description: 'Sender user info' },
    receiver: { ...partieAvecPresenceSchema, description: 'Receiver user info' },
  },
} as const;

/**
 * Le refus d'une relance (#22743) : l'enveloppe d'erreur, PLUS `nextRemindAt` à sa racine — sans cette déclaration
 * `fast-json-stringify` retirerait la date que le client affiche (« Relance possible dans 5 h »).
 */
const refusDeRelanceSchema = {
  ...errorResponseSchema,
  properties: {
    ...errorResponseSchema.properties,
    nextRemindAt: {
      type: 'string',
      format: 'date-time',
      nullable: true,
      description: 'FRIEND_REQUEST_REMIND_TOO_SOON: when the reminder becomes possible. FRIEND_REQUEST_REMIND_EXHAUSTED: null',
    },
  },
} as const;

/**
 * La CHARGE d'une demande, `conversation` COMPRISE — EXPORTÉE (#4283) pour la
 * même raison que ci-dessus.
 *
 * Le schéma partagé ne la déclare pas — et c'était le défaut ORIGINAL : le
 * handler d'acceptation greffe `conversation` sur l'objet rendu
 * (`repondreDemande`), que `friendRequestSchema` NU supprimait à la
 * sérialisation. Réparé ici (#4162) pour `/directory/friend-requests/:id` —
 * et SILENCIEUSEMENT intact sur `routes/friends.ts`, l'adresse que l'app
 * ANDROID appelle encore pour accepter (`FriendApi.respond` →
 * `FriendRepository.kt`, `ContactsViewModel.kt`, `DiscoverViewModel.kt`) :
 * iOS a basculé son `respond()` vers `/directory/friend-requests/:id`, Android
 * non. Un utilisateur Android qui acceptait une demande n'a jamais appris où
 * parler à son nouvel ami sans relancer une requête — exactement le défaut que
 * ce schéma corrige ici, laissé intact une adresse plus loin.
 */
export const demandeAvecConversationSchema = {
  type: 'object',
  properties: {
    ...demandeAvecPresenceSchema.properties,
    conversation: {
      type: 'object',
      nullable: true,
      properties: {
        id: { type: 'string' },
        identifier: { type: 'string' },
        type: { type: 'string' },
      },
    },
    // Les deux gestes qui SUPPRIMENT la ligne (`cancel`, `dismiss`) rendent
    // cet accusé — la même route, deux formes de succès.
    deleted: { type: 'boolean' },
    message: { type: 'string' },
  },
} as const;

const corpsEnvoi = z.object({
  receiverId: z.string().min(1),
  message: z.string().max(200).optional(),
  // Lu par la loi des crans, qui refuse tout ce qui n'en est pas un : le corps ne le
  // filtre pas, il le laisse dire `RELATION_LEVEL_INVALID` plutôt qu'un 400 muet.
  targetLevel: z.unknown().optional(),
});

const corpsAction = z.object({
  action: z.enum(['accept', 'reject', 'cancel', 'dismiss']),
});

function repondre<T>(reply: FastifyReply, resultat: Resultat<T>): unknown {
  if ('valeur' in resultat) return sendSuccess(reply, resultat.valeur);
  const { code, message, codeMetier, details } = resultat.refus;
  if (codeMetier) return sendError(reply, code, message, { code: codeMetier, ...(details ? { details } : {}) });
  if (code === 400) return sendBadRequest(reply, message);
  if (code === 409) return sendConflict(reply, message);
  return sendNotFound(reply, message);
}

export { repondre as repondreDemandeHTTP };

/**
 * `/directory/friend-requests` — UN chemin, dans les deux sens (#4162).
 *
 * ## Ce que ces trois routes remplacent
 *
 * Deux familles complètes coexistaient, montées sur le même préfixe, avec des
 * gardes divergentes — et le partage du trafic était INVERSÉ : les clients
 * appelaient les handlers les plus faibles. Trois routes listaient la même
 * chose, plus un fantôme (`GET /friend-requests` sans suffixe) qu'appelaient
 * deux sites web et qui n'a jamais existé : leur `if (response.ok)` avalait le
 * 404, et la page contacts historique affichait une liste vide DÉFINITIVE.
 *
 * Quatre gestes vivaient sur deux verbes et trois routes. Ils sont un seul
 * `PATCH … {action}` : accepter, refuser, annuler, écarter.
 */
export type GardesFriendRequests = {
  readonly parLecture: RateLimiter;
  readonly parEnvoi: RateLimiter;
  readonly parAction: RateLimiter;
  readonly budgetEpuise: (emetteurId: string) => Promise<boolean>;
};

/**
 * Les trois limiteurs de débit + le budget quotidien — EXPORTÉS (#4283) pour
 * que `routes/friends.ts` les PARTAGE au lieu d'exposer ses cinq routes SANS
 * AUCUNE garde d'abus.
 *
 * ## Ce que l'absence de partage aurait coûté
 *
 * `routes/friends.ts` sert le MÊME domaine sous une adresse plus ANCIENNE, que
 * l'app Android appelle encore pour les CINQ gestes (`FriendRepository.kt`) et
 * l'app iOS pour deux (`FriendService.receivedRequests` / `.sentRequests`).
 * Tant qu'elle n'appelait AUCUN de ces trois limiteurs, le budget quotidien
 * ci-dessous ne protégeait RIEN : un appelant plafonné sur
 * `/directory/friend-requests` pouvait continuer d'arroser des demandes par
 * `/friend-requests` sans qu'aucun compteur ne le voie — deux adresses pour un
 * seul domaine ne doivent JAMAIS receler deux budgets.
 *
 * L'usine est appelée UNE FOIS PAR SURFACE — chaque plugin Fastify enregistré
 * via `server.register()` est encapsulé, donc `routes/friends.ts` obtient son
 * PROPRE objet `RateLimiter`. Ce qui unifie l'application n'est pas le
 * partage de l'INSTANCE mais celui du `keyPrefix` : les deux exemplaires
 * incrémentent la MÊME clé Redis pour le même acteur, quelle que soit
 * l'adresse par laquelle il est passé.
 */
export function creerGardesFriendRequests(fastify: FastifyInstance): GardesFriendRequests {
  const parLecture = createCustomRateLimiter(
    { max: 60, windowMs: 60_000, keyPrefix: 'dir:fr:u', message: 'Trop de requêtes. Patientez une minute.', keyGenerator: callerRateKey },
    fastify.redis ?? undefined
  );
  const parEnvoi = createCustomRateLimiter(
    { max: 20, windowMs: 60_000, keyPrefix: 'dir:fr:send:u', message: 'Trop de demandes envoyées. Patientez une minute.', keyGenerator: callerRateKey },
    fastify.redis ?? undefined
  );
  const parAction = createCustomRateLimiter(
    { max: 60, windowMs: 60_000, keyPrefix: 'dir:fr:act:u', message: 'Trop d\'actions. Patientez une minute.', keyGenerator: callerRateKey },
    fastify.redis ?? undefined
  );

  /** Consomme le budget d'envois, et dit si l'appelant l'a épuisé. */
  async function budgetEpuise(emetteurId: string): Promise<boolean> {
    const redis = fastify.redis;
    // Sans Redis (test, exécution directe), le budget ne s'applique pas :
    // c'est le limiteur par minute qui borne. Dit ici plutôt que subi.
    if (!redis || !emetteurId) return false;

    const cle = `dir:fr:budget:u:${emetteurId}`;
    const total = await consumeBudget(redis, cle, 1, FENETRE_BUDGET_SECONDES);
    return total > BUDGET_ENVOIS_PAR_JOUR;
  }

  return { parLecture, parEnvoi, parAction, budgetEpuise };
}

export async function directoryFriendRequestsRoutes(fastify: FastifyInstance) {
  const { parLecture, parEnvoi, parAction, budgetEpuise } = creerGardesFriendRequests(fastify);

  // ─── Lister ────────────────────────────────────────────────────────────────

  fastify.get('/friend-requests', {
    onRequest: [fastify.authenticate],
    preHandler: [parLecture.middleware()],
    schema: {
      description: 'List friend requests. Replaces the three listings and the phantom GET /friend-requests.',
      tags: ['directory'],
      summary: 'List friend requests',
      querystring: {
        type: 'object',
        properties: {
          direction: { type: 'string', enum: ['received', 'sent', 'any'], default: 'received' },
          status: { type: 'string', enum: ['pending', 'accepted', 'rejected', 'blocked'] },
          q: { type: 'string', description: 'Filter on the other party name — server side' },
          peerId: { type: 'string', description: 'Only the requests between the caller and this user (#19450) — blocked: empty list' },
          cursor: { type: 'string', description: 'createdAt of the last row of the previous page (ISO)' },
          limit: { type: 'string', description: `1..${LIMITE_MAX_DEMANDES}` },
          include: { type: 'string', description: 'Comma-separated extras. `game`: the compact game block of each friend, batched (#22743)' },
        },
      },
      response: {
        200: {
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: { type: 'array', items: demandeAvecPresenceSchema },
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
        429: errorResponseSchema,
        500: errorResponseSchema,
      },
      security: [{ bearerAuth: [] }],
    },
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const query = request.query as {
        direction?: DirectionDemande; status?: string; q?: string; peerId?: string; cursor?: string; limit?: string; include?: string;
      };

      const resultat = await listerDemandes(fastify, request, {
        acteurId: request.user!.userId,
        ...query,
      });

      if ('refus' in resultat) return repondre(reply, resultat);

      const { items, ...pagination } = resultat.valeur;
      const charge = { success: true, data: items, pagination };

      if (sendWithETag(request, reply, charge)) return reply;

      return sendSuccess(reply, items, { pagination } as never);
    } catch (error) {
      logError(fastify.log, 'List friend requests error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  // ─── Envoyer ───────────────────────────────────────────────────────────────

  fastify.post('/friend-requests', {
    onRequest: [fastify.authenticate],
    preHandler: [appVersionFloorPreHandler, parEnvoi.middleware()],
    schema: {
      description: 'Send a friend request. Carries the union of both former families\' guards, plus the blocking check.',
      tags: ['directory'],
      summary: 'Send friend request',
      body: {
        type: 'object',
        required: ['receiverId'],
        properties: {
          receiverId: { type: 'string' },
          message: { type: 'string', maxLength: 200 },
          targetLevel: { type: 'string', description: 'ACQUAINTANCE | FRIEND | CLOSE | BLOOD — absent reads FRIEND' },
        },
      },
      response: {
        201: {
          type: 'object',
          properties: { success: { type: 'boolean', example: true }, data: demandeAvecPresenceSchema },
        },
        400: errorResponseSchema,
        401: errorResponseSchema,
        404: errorResponseSchema,
        409: errorResponseSchema,
        410: errorResponseSchema,
        429: errorResponseSchema,
        500: errorResponseSchema,
      },
      security: [{ bearerAuth: [] }],
    },
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const body = corpsEnvoi.parse(request.body);
      const emetteurId = request.user!.userId;

      if (await budgetEpuise(emetteurId)) {
        return reply.code(429).send({
          success: false,
          error: 'Budget quotidien de demandes atteint.',
          message: 'Budget quotidien de demandes atteint. Il se réinitialise dans les prochaines heures.',
          code: 'FRIEND_REQUEST_BUDGET_EXCEEDED',
        });
      }

      const resultat = await envoyerDemande(fastify, request, {
        emetteurId,
        receveurId: body.receiverId,
        message: body.message,
        targetLevel: body.targetLevel,
      });

      if ('refus' in resultat) return repondre(reply, resultat);

      return sendSuccess(reply, resultat.valeur, { statusCode: 201 });
    } catch (error) {
      // Le cmid a été appliqué mais son résultat n'est plus relisible, et l'op
      // DIVERGE : la rejouer recréerait une ligne que l'auteur a fait
      // disparaître. 410 le dit — le geste a eu lieu, il n'y a rien à refaire.
      if (error instanceof MutationResultGone) {
        return sendGone(reply, 'Friend request already applied, its result is gone', { code: 'MUTATION_RESULT_GONE' });
      }
      if (error instanceof z.ZodError) return sendBadRequest(reply, 'Donnees invalides');

      logError(fastify.log, 'Create friend request error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  // ─── Répondre ──────────────────────────────────────────────────────────────

  fastify.patch<{ Params: { id: string } }>('/friend-requests/:id', {
    onRequest: [fastify.authenticate],
    preHandler: [appVersionFloorPreHandler, parAction.middleware()],
    schema: {
      description: 'Act on a friend request: accept, reject, cancel or dismiss. Replaces the two PATCH and the DELETE.',
      tags: ['directory'],
      summary: 'Act on a friend request',
      params: {
        type: 'object',
        required: ['id'],
        properties: { id: { type: 'string' } },
      },
      body: {
        type: 'object',
        required: ['action'],
        properties: { action: { type: 'string', enum: [...ACTIONS] } },
      },
      response: {
        200: {
          type: 'object',
          properties: { success: { type: 'boolean', example: true }, data: demandeAvecConversationSchema },
        },
        400: errorResponseSchema,
        401: errorResponseSchema,
        404: errorResponseSchema,
        409: errorResponseSchema,
        429: errorResponseSchema,
        500: errorResponseSchema,
      },
      security: [{ bearerAuth: [] }],
    },
  }, async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
    try {
      const { action } = corpsAction.parse(request.body);

      return repondre(reply, await repondreDemande(fastify, request, {
        acteurId: request.user!.userId,
        demandeId: request.params.id,
        action: action as ActionDemande,
      }));
    } catch (error) {
      if (error instanceof z.ZodError) return sendBadRequest(reply, 'Donnees invalides');

      logError(fastify.log, 'Act on friend request error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  // ─── Relancer ──────────────────────────────────────────────────────────────

  fastify.post<{ Params: { id: string } }>('/friend-requests/:id/remind', {
    onRequest: [fastify.authenticate],
    preHandler: [appVersionFloorPreHandler, parAction.middleware()],
    schema: {
      description:
        'Remind a pending friend request (#22743). Sender only. The receiver is notified again through the friend-request circuit and the request moves up in their list (`remindedAt`). ' +
        'The rule lives in @meeshy/shared (friend-request-remind): 24 h after the last send, three reminders at most. ' +
        'Too early: 409 FRIEND_REQUEST_REMIND_TOO_SOON with `nextRemindAt`. Cap reached: 409 FRIEND_REQUEST_REMIND_EXHAUSTED with `nextRemindAt: null`.',
      tags: ['directory'],
      summary: 'Remind a friend request',
      params: {
        type: 'object',
        required: ['id'],
        properties: { id: { type: 'string' } },
      },
      response: {
        200: {
          type: 'object',
          properties: { success: { type: 'boolean', example: true }, data: demandeAvecPresenceSchema },
        },
        401: errorResponseSchema,
        404: errorResponseSchema,
        409: refusDeRelanceSchema,
        429: errorResponseSchema,
        500: errorResponseSchema,
      },
      security: [{ bearerAuth: [] }],
    },
  }, async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
    try {
      return repondre(reply, await relancerDemande(fastify, request, {
        acteurId: request.user!.userId,
        demandeId: request.params.id,
      }));
    } catch (error) {
      logError(fastify.log, 'Remind friend request error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });
}
