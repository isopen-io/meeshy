import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { BRING_MESSAGES, BRING_RING_WINDOW_MS, BRING_STOP_REPLIES, bringSendBodySchema, bringStopBodySchema } from '@meeshy/shared/types/bring';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { appVersionFloorPreHandler } from '../../middleware/app-version-floor';
import { getCacheStore } from '../../services/CacheStore';
import { getPushNotificationService } from '../../services/PushNotificationService';
import { bringAvailability, sendBring, stopBring, stopBringsOnBlock, stopBringsOnReceptionCut, type BringDeps, type BringOutcome, type BringQuota } from '../../services/bring/bringService';
import { recordBringPhrase } from '../../services/bring/bringPhrases';
import { bringPhraseDepsOf } from '../../services/bring/bringPhrasesDeps';
import { bringRecipientsOf } from '../../services/bring/bringRecipients';
import { bringServiceEnabled, criticalAlertsGranted } from '../../services/bring/bringPush';
import { thresholdsNow } from '../../services/relations/relationRequestGate';
import { relationIoOf } from '../../socketio/relationEvents';
import { createCustomRateLimiter, rateLimitDisabled, type RateLimiter } from '../../utils/rate-limiter.js';
import { logError } from '../../utils/logger';
import { guardedInterval } from '../../utils/guarded-timer.js';
import { sendInternalError, sendSuccess } from '../../utils/response';
import { errorResponses, otherUserOf, relationLimiter, sendCoded, userIdParams } from '../relations/shared';

/**
 * Le jour calendaire le plus long (changement d'heure) plus une marge : la clé du
 * compteur porte le JOUR du destinataire, la durée de vie ne sert qu'à l'effacer.
 */
const QUOTA_WINDOW_MS = 26 * 3_600_000;

/** Le pas du balayage du registre des Brings vivants : une entrée échue ne survit pas plus de cinq minutes. */
const BRING_LIVE_SWEEP_MS = 5 * 60_000;

/**
 * Un limiteur par plafond (1, 3, 30…), tous sur le MÊME préfixe : le compteur d'une
 * paire et d'un jour est unique, seul le plafond qui le juge suit le niveau du moment.
 * La limitation coupée hors production (`RATE_LIMIT_DISABLED`) compte comme illimitée :
 * ce n'est pas une panne du compteur, qui seule ferme le Bring (#14475).
 */
export function bringQuotaOf(fastify: { redis?: unknown }): BringQuota {
  const limiters = new Map<number, RateLimiter>();
  const limiterFor = (perDay: number): RateLimiter => {
    const existing = limiters.get(perDay);
    if (existing) return existing;
    const created = createCustomRateLimiter(
      { max: perDay, windowMs: QUOTA_WINDOW_MS, keyPrefix: 'bring:day' },
      (fastify.redis ?? undefined) as never,
    );
    limiters.set(perDay, created);
    return created;
  };
  return {
    consume: async (perDay, key, cost) => {
      if (rateLimitDisabled()) return { remaining: perDay, exceeded: false };
      const info = await limiterFor(perDay).consume(key, cost);
      return info === null ? null : { remaining: info.remaining, exceeded: info.retryAfter !== undefined };
    },
    release: (perDay, key) => limiterFor(perDay).release(key, 1),
  };
}

export function bringDepsOf(fastify: FastifyInstance, quota: BringQuota): BringDeps {
  const cache = getCacheStore();
  return {
    prisma: fastify.prisma,
    cache,
    recipients: bringRecipientsOf(cache),
    quota,
    thresholds: thresholdsNow(),
    io: relationIoOf(fastify),
    push: getPushNotificationService(fastify.prisma),
    now: () => new Date(),
    criticalAlerts: criticalAlertsGranted(),
    enabled: bringServiceEnabled(),
    report: (message, error) => logError(fastify.log, message, error),
    onPhrase: (spoken) => {
      setImmediate(() => void recordBringPhrase(bringPhraseDepsOf(fastify), spoken));
    },
  };
}

const reply$ = <T>(reply: FastifyReply, outcome: BringOutcome<T>) =>
  outcome.ok === true ? sendSuccess(reply, outcome.data, { statusCode: outcome.status }) : sendCoded(reply, outcome.status, outcome.message, outcome.code);

const availabilitySchema = {
  type: 'object',
  properties: {
    userId: { type: 'string' },
    available: { type: 'boolean' },
    perDay: { type: 'number', nullable: true },
    remainingToday: { type: 'number', nullable: true },
    resetsAt: { type: 'string' },
  },
} as const;

const sentSchema = {
  type: 'object',
  properties: {
    bringId: { type: 'string' },
    toUserId: { type: 'string' },
    sentAt: { type: 'string' },
    expiresAt: { type: 'string' },
    perDay: { type: 'number', nullable: true },
    remainingToday: { type: 'number', nullable: true },
    message: { type: 'string', description: 'The ready-made message this Bring carries, absent when none was kept.' },
  },
} as const;

const envelope = (data: object) => ({ type: 'object', properties: { success: { type: 'boolean' }, data } }) as const;

const bringIdParams = {
  type: 'object',
  required: ['bringId'],
  properties: { bringId: { type: 'string', maxLength: 64 } },
} as const;

/**
 * Les corps ne se REFUSENT pas (#26042) : ces schémas décrivent sans contraindre (ni `type`, ni `enum`), et la lecture
 * tolérante de `@meeshy/shared/types/bring` ignore ce qu'elle ne connaît pas. Absent, Fastify les présente `null`.
 */
const sendBody = {
  description: `Optional: { "message": ${BRING_MESSAGES.map((id) => `"${id}"`).join(' | ')} }. An unknown value rings without a message.`,
} as const;
const stopBody = {
  description: `Optional: { "reply": ${BRING_STOP_REPLIES.map((id) => `"${id}"`).join(' | ')} }, told to the sender. No effect from the sender; an unknown value stops without a reply.`,
} as const;

/**
 * `/bring` — faire sonner le téléphone d'un Ami, d'un Proche ou d'un Sang, pour
 * l'urgence extrême (#13936, D-3). Contrat : `@meeshy/shared/types/bring`. Règles
 * et raisons : `services/bring/bringService.ts`.
 */
export async function bringRoutes(fastify: FastifyInstance): Promise<void> {
  const quota = bringQuotaOf(fastify);
  const deps = () => bringDepsOf(fastify, quota);
  // Le QUOTA du jour borne les sonneries ; ces seaux ne bornent que le débit des requêtes
  // (un Sang a droit à trente Brings par jour, chacun suivi de son arrêt).
  const reads = relationLimiter(fastify, 'bring:read:u', 120);
  const sends = relationLimiter(fastify, 'bring:send:u', 60);
  const stops = relationLimiter(fastify, 'bring:stop:u', 120);

  // Le registre des Brings vivants n'a pas de durée de vie (#23426) : ce balayage efface ce qui s'est tu de lui-même.
  const sweeper = guardedInterval({
    name: 'bring-live-sweep',
    everyMs: BRING_LIVE_SWEEP_MS,
    logger: { error: (message, error) => logError(fastify.log, message, error) },
    run: () => bringRecipientsOf(getCacheStore()).sweep(),
  });
  sweeper.unref?.();
  fastify.addHook('onClose', async () => clearInterval(sweeper));

  fastify.get<{ Params: { userId: string } }>('/:userId', {
    onRequest: [fastify.authenticate],
    preHandler: [appVersionFloorPreHandler, reads.middleware()],
    schema: {
      description: 'Can I Bring this person, and how many are left today? available:false hides the button, without saying why.',
      tags: ['bring'],
      summary: 'Bring availability',
      params: userIdParams,
      response: { 200: envelope(availabilitySchema), ...errorResponses },
      security: [{ bearerAuth: [] }],
    },
  }, async (request: FastifyRequest<{ Params: { userId: string } }>, reply: FastifyReply) => {
    try {
      const otherId = otherUserOf(request, reply);
      if (otherId === null) return reply;
      return sendSuccess(reply, await bringAvailability(deps(), request.user!.userId, otherId.toLowerCase()));
    } catch (error) {
      logError(fastify.log, 'Bring availability error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  fastify.post<{ Params: { userId: string }; Body: unknown }>('/:userId', {
    onRequest: [fastify.authenticate],
    preHandler: [appVersionFloorPreHandler, sends.middleware()],
    schema: {
      description: `Ring this person's phone for an extreme emergency (through Do Not Disturb). Open from Friend, a daily quota per pair, refused with the same BRING_NOT_ALLOWED whether the link is too low, my Bring is blocked or their reception is off. Rings for ${BRING_RING_WINDOW_MS / 1000} s at most.`,
      tags: ['bring'],
      summary: 'Send a Bring',
      params: userIdParams,
      body: sendBody,
      response: { 200: envelope(sentSchema), 201: envelope(sentSchema), 403: errorResponseSchema, 503: errorResponseSchema, ...errorResponses },
      security: [{ bearerAuth: [] }],
    },
  }, async (request: FastifyRequest<{ Params: { userId: string }; Body: unknown }>, reply: FastifyReply) => {
    try {
      const otherId = otherUserOf(request, reply);
      if (otherId === null) return reply;
      return reply$(reply, await sendBring(deps(), request.user!.userId, otherId.toLowerCase(), bringSendBodySchema.parse(request.body).message));
    } catch (error) {
      logError(fastify.log, 'Send Bring error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  fastify.delete<{ Params: { bringId: string }; Body: unknown }>('/:bringId', {
    onRequest: [fastify.authenticate],
    preHandler: [appVersionFloorPreHandler, stops.middleware()],
    schema: {
      description: 'Stop a Bring: the recipient (one gesture) or the sender (cancel). Stops every device of the recipient. An optional reply from the recipient is told to the sender.',
      tags: ['bring'],
      summary: 'Stop a Bring',
      params: bringIdParams,
      body: stopBody,
      response: {
        200: envelope({ type: 'object', properties: { bringId: { type: 'string' }, stopped: { type: 'boolean' }, reply: { type: 'string', description: 'The reply that was kept and told to the sender, absent otherwise.' } } }),
        403: errorResponseSchema,
        503: errorResponseSchema,
        ...errorResponses,
      },
      security: [{ bearerAuth: [] }],
    },
  }, async (request: FastifyRequest<{ Params: { bringId: string }; Body: unknown }>, reply: FastifyReply) => {
    try {
      return reply$(reply, await stopBring(deps(), request.user!.userId, request.params.bringId.toLowerCase(), bringStopBodySchema.parse(request.body).reply));
    } catch (error) {
      logError(fastify.log, 'Stop Bring error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });
}

/**
 * Un blocage utilisateur vient d'être posé (`routes/directory/blocks.ts`) : les
 * Brings en vol entre les deux s'arrêtent chez leur destinataire, sans rien
 * apprendre au bloqué. La route l'ATTEND avant de répondre (#23427) : l'acquittement
 * du blocage ne précède plus l'arrêt. Ne rejette jamais : le blocage est déjà écrit,
 * un arrêt en échec se journalise.
 */
export async function stopBringsAfterUserBlock(fastify: FastifyInstance, blockerId: string, blockedId: string): Promise<void> {
  try {
    await stopBringsOnBlock(bringDepsOf(fastify, bringQuotaOf(fastify)), { blockerId, blockedId, scope: 'user' });
  } catch (error: unknown) {
    logError(fastify.log, 'Bring not stopped after block:', error);
  }
}

/**
 * Les préférences de notification de `userId` viennent d'être écrites (#14474) : si
 * « Recevoir des Bring » y est coupé, les Brings en vol vers lui s'arrêtent sur tous ses
 * appareils, sans rien apprendre à leurs expéditeurs. Best-effort : l'écriture est faite ;
 * service éteint ⇒ aucun Bring ne peut sonner, rien à relire.
 */
export function stopBringsAfterReceptionWrite(fastify: FastifyInstance, userId: string): void {
  if (!bringServiceEnabled()) return;
  const stop = async () => stopBringsOnReceptionCut(bringDepsOf(fastify, bringQuotaOf(fastify)), userId);
  stop().catch((error: unknown) => logError(fastify.log, 'Bring not stopped after reception cut:', error));
}
