/**
 * Socket.IO Rate Limiter - Prevents DoS attacks via excessive Socket.IO events
 *
 * CVE-002 Fix: budgets de debit par evenement Socket.IO, a fenetre FIXE,
 * portee par REDIS des qu'un hote est pose (`setSocketRateLimiterRedis`) et par
 * le magasin memoire du processus sinon. Le plafond annonce est donc celui de
 * la GRAPPE, et non celui d'un processus (#21946).
 *
 * Cet en-tete annoncait « in-memory or Redis-backed » depuis l'origine, quand
 * aucun chemin Redis n'existait : `grep -in redis` n'en rendait que des
 * commentaires. Une affirmation fausse sur une borne d'abus coute plus qu'une
 * affirmation absente — elle se relit comme une garde de grappe deja posee,
 * donc comme une raison de ne pas regarder.
 */

import type { MeeshySocket as Socket } from '../socketio/typed-socket';
import { REACTION_SYNC_BUDGET, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { CALL_ERROR_CODES } from '@meeshy/shared/types/call-error-codes';
import type { CallError } from '@meeshy/shared/types/video-call';
import type { Redis } from 'ioredis';
import { logger } from './logger.js';
import type { RateLimiter } from './rate-limiter.js';

export interface RateLimitConfig {
  maxRequests: number;
  windowMs: number;
  keyPrefix?: string;
}


/**
 * Le verdict d'un débit, et l'IDENTITÉ de la fenêtre qu'il a chargée (#21945).
 *
 * `checkLimit` ne rendait qu'un booléen, et `getRateLimitInfo` appelé juste
 * après ne peut pas DIRE s'il regarde la même fenêtre : sur un `Map` à fenêtre
 * fixe, l'entrée peut avoir roulé entre les deux appels, et son `resetTime`
 * fabriqué (branche « entrée absente ») ressemble à celui d'une entrée vivante.
 * Un rendu a besoin de savoir à quelle fenêtre son jeton appartient — sans quoi
 * il créditerait une fenêtre qui ne l'a jamais chargé.
 */
export type RateLimitSpend = {
  readonly allowed: boolean;
  /** `resetTime` de la fenêtre chargée — la clé qu'un rendu doit retrouver. */
  readonly window: number;
  /** Ce qu'il reste de cette fenêtre, en MILLISECONDES (jamais en secondes). */
  readonly resetInMs: number;
};

/**
 * Socket.IO rate limit configurations
 */
export const SOCKET_RATE_LIMITS = {
  MESSAGE_SEND: {
    maxRequests: 20,
    windowMs: 60000, // 1 minute
    keyPrefix: 'socket:message:send'
  },
  /**
   * Per-conversation burst guard: prevents a single user from flooding one
   * conversation even while staying within the global 20 msg/min budget.
   * Key = `${keyPrefix}:${userId}:${conversationId}` (constructed by caller).
   */
  MESSAGE_SEND_PER_CONVERSATION: {
    maxRequests: 10,
    windowMs: 10000, // 10 seconds — allows bursts of up to 10 in a conversation
    keyPrefix: 'socket:message:send-conv'
  },
  /**
   * #21945 — L'ALLOCATION DE REJEU : combien de fois, par compte et par minute,
   * un envoi dont le serveur possède déjà la ligne peut être rendu GRATUIT.
   *
   * Un rejeu au même `clientMessageId` n'écrit rien (dédup précoce ou `P2002`),
   * donc son jeton d'envoi est un débit dont l'écriture n'a pas eu lieu — la
   * doctrine du dépôt le REND (`givenBackOnFailure`, #20795). Mais un rendu
   * INCONDITIONNEL ferait d'un rejeu une lecture de base gratuite et sans
   * plafond : l'allocation est ce qui borne cette surface, et le rendu s'arrête
   * avec elle (au-delà, un rejeu paie comme tout envoi).
   *
   * Dimensionnée sur l'enveloppe LÉGITIME de `MESSAGE_SEND` : les 20 messages
   * qu'une minute admet, chacun rejoué trois fois (ack perdu ⇒ repli REST ⇒
   * réémission socket ⇒ drain de l'outbox). Pas un de plus.
   */
  MESSAGE_SEND_REPLAY: {
    maxRequests: 60,
    windowMs: 60000,
    keyPrefix: 'socket:message:send-replay'
  },
  CALL_INITIATE: {
    maxRequests: 5,
    windowMs: 60000, // 1 minute
    keyPrefix: 'socket:call:initiate'
  },
  CALL_JOIN: {
    maxRequests: 20,
    windowMs: 60000, // 1 minute
    keyPrefix: 'socket:call:join'
  },
  CALL_SIGNAL: {
    maxRequests: 100,
    windowMs: 10000, // 10 seconds
    keyPrefix: 'socket:call:signal'
  },
  // #17952 — the ringing preview link has its own budget: a preview burst
  // from one device must never starve the real call's offer/answer.
  CALL_PREVIEW_SIGNAL: {
    maxRequests: 100,
    windowMs: 10000,
    keyPrefix: 'socket:call:preview-signal'
  },
  // Audit gateway prod 2026-07-02 (C2) — 50/5s was tuned for a single steady
  // trickle, but real clients flush a full ICE gathering pass (15-25
  // candidates within milliseconds) AND re-gather on every renegotiation
  // (camera toggle, ICE restart) — a healthy 262s call observed 7 such
  // cycles. The old budget let one gathering flush exhaust the window and
  // throttle a live call (prod: call killed 382ms after connecting).
  // Candidates are redundant by design (loss-tolerant), so widening this is
  // safe — it only prevents legitimate bursts from being mistaken for abuse.
  CALL_ICE_CANDIDATE: {
    maxRequests: 150,
    windowMs: 5000,
    keyPrefix: 'socket:call:ice'
  },
  CALL_LEAVE: {
    maxRequests: 20,
    windowMs: 60000, // 1 minute
    keyPrefix: 'socket:call:leave'
  },
  MEDIA_TOGGLE: {
    maxRequests: 50,
    windowMs: 60000, // 1 minute
    keyPrefix: 'socket:call:media'
  },
  CALL_TRANSCRIPTION_SEGMENT: {
    maxRequests: 60,
    windowMs: 10000, // 10 seconds (real-time transcription bursts)
    keyPrefix: 'socket:call:transcription'
  },
  CALL_HEARTBEAT: {
    maxRequests: 12,
    windowMs: 60000, // 1 minute — client heartbeats every ~10s, generous buffer for jitter
    keyPrefix: 'socket:call:heartbeat'
  },
  CALL_QUALITY_REPORT: {
    maxRequests: 30,
    windowMs: 60000, // 1 minute — client reports stats every few seconds
    keyPrefix: 'socket:call:quality'
  },
  // Fire-and-forget lifecycle telemetry emitted once per finished call —
  // a handful per minute covers normal use with headroom for retries.
  CALL_ANALYTICS: {
    maxRequests: 10,
    windowMs: 60000, // 1 minute
    keyPrefix: 'socket:call:analytics'
  },
  // La note d'après-appel (#8072) : une par appel terminé, quelques-unes
  // par minute laissent la marge d'une correction.
  CALL_QUALITY_FEEDBACK: {
    maxRequests: 10,
    windowMs: 60000, // 1 minute
    keyPrefix: 'socket:call:quality-feedback'
  },
  CALL_RECORDING: {
    maxRequests: 20,
    windowMs: 60000,
    keyPrefix: 'socket:call:recording'
  },
  /** #8433 — inviter quelqu'un dans un appel en cours fait sonner un tiers : rare par nature. */
  CALL_INVITE: {
    maxRequests: 10,
    windowMs: 60000,
    keyPrefix: 'socket:call:invite'
  },
  /** #8438 — couper le micro d'un participant. */
  CALL_MODERATION: {
    maxRequests: 20,
    windowMs: 60000,
    keyPrefix: 'socket:call:moderation'
  },
  /** #8439 — réactions d'appel : cinq par seconde et par personne. */
  CALL_REACTION: {
    maxRequests: 5,
    windowMs: 1000,
    keyPrefix: 'socket:call:reaction'
  },
  /** #9214 — choisir le cadre en direct d'un appel à deux : dix choix par dix secondes et par personne. */
  CALL_FRAME_SELECT: {
    maxRequests: 10,
    windowMs: 10000,
    keyPrefix: 'socket:call:frame-select'
  },
  /** #8480 — demander l'aperçu d'un appel qui sonne : une fois par sonnerie, plus les reprises de socket. */
  CALL_PREVIEW_REQUEST: {
    maxRequests: 10,
    windowMs: 60000,
    keyPrefix: 'socket:call:preview-request'
  },
  CALL_SCREEN_CAPTURE: {
    maxRequests: 20,
    windowMs: 60000, // 1 minute — start/stop toggles only, not a steady stream
    keyPrefix: 'socket:call:screen-capture'
  },
  // Audit calling-feature routine 2026-07-03 — RECONNECTING/RECONNECTED/
  // REQUEST_ICE_SERVERS were the only call:* handlers left unrate-limited
  // (unlike every sibling: HEARTBEAT, QUALITY_REPORT, TRANSCRIPTION_SEGMENT,
  // ANALYTICS, SCREEN_CAPTURE). Each triggers a DB write or HMAC credential
  // mint, so a flooding client could still amplify load onto the DB/TURN
  // secret even though authorization was already enforced.
  CALL_RECONNECTING: {
    maxRequests: 20,
    windowMs: 60000, // 1 minute — one ICE-restart attempt notification per retry, generous buffer
    keyPrefix: 'socket:call:reconnecting'
  },
  CALL_RECONNECTED: {
    maxRequests: 20,
    windowMs: 60000, // 1 minute — mirrors CALL_RECONNECTING
    keyPrefix: 'socket:call:reconnected'
  },
  CALL_ICE_SERVERS_REFRESH: {
    maxRequests: 10,
    windowMs: 60000, // 1 minute — client refreshes at ~80% of TTL (minutes apart), not a steady stream
    keyPrefix: 'socket:call:ice-servers-refresh'
  },
  // Calling-stack audit 2026-07-05 — BACKGROUNDED/FOREGROUNDED were the last
  // call:* handlers left unrate-limited (every sibling lifecycle event does
  // check). Each triggers a full nested Prisma call-session lookup, so a
  // flooding client could still amplify DB load even though authorization
  // (resolveActiveCallParticipantId) was already enforced.
  CALL_BACKGROUNDED: {
    maxRequests: 20,
    windowMs: 60000, // 1 minute — one app-lifecycle transition notification per background, generous buffer
    keyPrefix: 'socket:call:backgrounded'
  },
  CALL_FOREGROUNDED: {
    maxRequests: 20,
    windowMs: 60000, // 1 minute — mirrors CALL_BACKGROUNDED
    keyPrefix: 'socket:call:foregrounded'
  },
  // Calling-stack audit 2026-07-05 (2) — `call:check-active` was the one
  // remaining call:* handler with NO rate limit at all (registered as a raw
  // string literal in CallEventsHandler.ts rather than a CALL_EVENTS
  // constant, which let it slide past the 2026-07-03 sweep above). It fans
  // out into 2-4 Prisma queries plus one `generateIceServers()` TURN-secret
  // HMAC mint PER matching in-progress call, with no payload required to
  // trigger it — a bigger amplification surface per call than the
  // already-limited CALL_ICE_SERVERS_REFRESH. Bound to one per socket
  // connect in normal operation (fired from `onConnect`), so a generous
  // per-minute budget only catches abusive/scripted flooding.
  CALL_CHECK_ACTIVE: {
    maxRequests: 20,
    windowMs: 60000, // 1 minute — mirrors CALL_RECONNECTING/CALL_RECONNECTED
    keyPrefix: 'socket:call:check-active'
  },
  /**
   * #10459 point 1 — `admin-metrics:subscribe` lit le rang en base à chaque appel.
   * Un écran s'abonne une fois par ouverture et une fois par reconnexion : dix par
   * minute et par compte laissent la marge d'une page qui bégaie, pas d'un martèlement.
   */
  ADMIN_METRICS_SUBSCRIBE: {
    maxRequests: 10,
    windowMs: 60000,
    keyPrefix: 'socket:admin-metrics:subscribe'
  },
  // Gateway calling-stack audit 2026-07-08 — `presence:app-state` was the one
  // remaining call-adjacent handler with zero throttling (no getUserId check
  // either, unlike every sibling). Impact per-event is minimal (sets a flag
  // on the socket, no DB write, no broadcast), but scenePhase transitions can
  // fire in bursts on a flaky device — a generous per-minute budget only
  // catches scripted flooding, not normal foreground/background churn.
  PRESENCE_APP_STATE: {
    maxRequests: 30,
    windowMs: 60000, // 1 minute
    keyPrefix: 'socket:presence:app-state'
  },
  // Calling-stack audit routine 2026-08-15 — `transcription-active` was the
  // last call:* lifecycle signal left unrate-limited (every sibling —
  // BACKGROUNDED/FOREGROUNDED/CHECK_ACTIVE/RECONNECTING — already checks).
  // It runs resolveActiveCallParticipantId() (a nested Prisma call-session
  // lookup) plus a second unconditional prisma.callSession.findUnique per
  // event, so a flooding client could still amplify DB load even though
  // authorization was already enforced. Mirrors CALL_BACKGROUNDED's budget —
  // one UI-transition notification per toggle, generous buffer for retries.
  CALL_TRANSCRIPTION_ACTIVE: {
    maxRequests: 20,
    windowMs: 60000, // 1 minute
    keyPrefix: 'socket:call:transcription-active'
  },
  REACTION_ADD: {
    maxRequests: 30,
    windowMs: 60000, // 1 minute — prevents emoji spam floods
    keyPrefix: 'socket:reaction:add'
  },
  REACTION_REMOVE: {
    maxRequests: 30,
    windowMs: 60000, // 1 minute — mirrors add limit
    keyPrefix: 'socket:reaction:remove'
  },
  /**
   * #22036 — LES ALLOCATIONS DE REJEU DES RÉACTIONS : combien de fois, par
   * compte et par minute, un geste de réaction qui ne change RIEN dans la base
   * peut être rendu gratuit.
   *
   * Même rôle que `MESSAGE_SEND_REPLAY` (#21945) et même raison de ne pas s'en
   * passer : un rendu inconditionnel ferait d'un no-op une suite de lectures
   * gratuite et sans plafond. Le rendu s'arrête avec l'allocation ; au-delà, un
   * no-op paie comme tout geste.
   *
   * Dimensionnées sur l'enveloppe LÉGITIME du seau qu'elles dispensent — ses 30
   * gestes, chacun rejoué trois fois, et les trois causes sont celles que les
   * gardes d'idempotence énumèrent déjà sur place : un double-fire d'interface
   * optimiste, un réessai socket après un accusé perdu, un second appareil qui
   * répète la même tape. Pas une de plus.
   *
   * CE QU'ELLES OUVRENT, et le dire fait partie du lot : le plafond du chemin
   * de réaction passe, par compte et par minute, de **30 à 120** — 30 gestes
   * écrivants plus 90 no-op dispensés. Un plafond quadruplé sur des lectures,
   * borné, par compte, et sous le limiteur global de 300 req/min par IP. C'est
   * la même forme que le 20 → 80 de #21945.
   *
   * Un seau par SENS, comme les budgets qu'elles dispensent : saturer les
   * rejeux d'ajout ne doit pas fermer le rendu d'un retrait, qui est l'autre
   * moitié du double-tap.
   */
  REACTION_ADD_REPLAY: {
    maxRequests: 90,
    windowMs: 60000,
    keyPrefix: 'socket:reaction:add-replay'
  },
  REACTION_REMOVE_REPLAY: {
    maxRequests: 90,
    windowMs: 60000,
    keyPrefix: 'socket:reaction:remove-replay'
  },
  /**
   * Read-only, triggered on conversation open AND on every socket reconnect
   * (one demand per mounted bubble). Must not be blocked by the stricter
   * REACTION_ADD write limit or users can't view reactions after hitting the
   * emoji-send budget.
   *
   * Le budget lui-même vit dans `@meeshy/shared` : le client web s'en sert pour
   * CADENCER sa réconciliation sous ce plafond, et deux copies du même nombre
   * divergeraient au premier ajustement. Seule la clé Redis reste ici.
   */
  REACTION_SYNC: {
    ...REACTION_SYNC_BUDGET,
    keyPrefix: 'socket:reaction:sync'
  },
  SOCKET_AUTH: {
    maxRequests: 10,
    windowMs: 60000, // 1 minute — prevents credential stuffing via WS
    keyPrefix: 'socket:auth'
  },
  MESSAGE_EDIT: {
    maxRequests: 20,
    windowMs: 60000, // 1 minute — same budget as send; edits are less frequent
    keyPrefix: 'socket:message:edit'
  },
  MESSAGE_DELETE: {
    maxRequests: 20,
    windowMs: 60000, // 1 minute
    keyPrefix: 'socket:message:delete'
  },
  // #9617 — `message:capture-detected` et son jumeau REST : une déclaration de
  // capture d'écran ou d'enregistrement, par acteur ET par conversation (clé
  // composée par `captureRateLimitKey`). Une personne prend rarement plus de
  // six captures par minute ; le budget arrête l'inondation d'avis système.
  MESSAGE_CAPTURE: {
    maxRequests: 6,
    windowMs: 60000,
    keyPrefix: 'socket:message:capture'
  },
  // #9617 (audit A1) — les AVIS écrits, par acteur et conversation : au plus
  // trente par heure, quel que soit le nombre de déclarations. Chaque avis
  // compte comme non lu pour tous et fait remonter la conversation.
  MESSAGE_CAPTURE_NOTICES_HOURLY: {
    maxRequests: 30,
    windowMs: 3600000,
    keyPrefix: 'capture:notices:hourly'
  },
  // #8892 — `viewing:start` : une ouverture de conversation. Le geste est
  // rare (naviguer d'un fil à l'autre) ; le budget n'arrête que le script.
  CONVERSATION_VIEWING: {
    maxRequests: 60,
    windowMs: 60000,
    keyPrefix: 'socket:viewing'
  },
  // #9061 — `viewing:activity` : le client émet au plus une fois toutes les
  // deux secondes pendant qu'on défile, écoute ou agit (30/min) ; le budget
  // laisse deux appareils actifs et n'arrête que le script.
  CONVERSATION_ACTIVITY: {
    maxRequests: 90,
    windowMs: 60000,
    keyPrefix: 'socket:viewing-activity'
  },
  TYPING_INDICATOR: {
    maxRequests: 60,
    windowMs: 60000, // 1 minute — global guard; per-conversation 2s throttle is the primary gate
    keyPrefix: 'socket:typing'
  },
  LOCATION_LIVE_UPDATE: {
    maxRequests: 120,
    windowMs: 60000, // 1 minute — allows ~2 GPS updates/sec (typical accuracy)
    keyPrefix: 'socket:location:live-update'
  },
  LOCATION_LIVE_START: {
    maxRequests: 10,
    windowMs: 60000, // 1 minute
    keyPrefix: 'socket:location:live-start'
  },
  LOCATION_LIVE_STOP: {
    maxRequests: 10,
    windowMs: 60000, // 1 minute
    keyPrefix: 'socket:location:live-stop'
  },
  CONVERSATION_JOIN: {
    maxRequests: 30,
    windowMs: 60000, // 1 minute
    keyPrefix: 'socket:conversation:join'
  }
};

/**
 * LE MAGASIN DES BUDGETS SOCKET, PORTÉ PAR LA GRAPPE (#21946)
 *
 * Il vivait dans une `Map` d'INSTANCE pour les **56** budgets du dépôt (48 dans
 * la table ci-dessus, huit déclarés chez leur handler), et l'en-tête de ce
 * fichier annonçait
 * depuis l'origine un Redis qui n'existait pas — `grep -in redis` n'y rendait
 * que des commentaires. Conséquences, les deux déterministes :
 *
 * - **Multi-instance** : « 20 envois par minute » valait 20·N avec N
 *   passerelles. Aucune clé partagée, donc aucune instance ne voyait le débit
 *   de l'autre — et l'adaptateur Redis (`socketio/redis-adapter.ts`) prouve
 *   que la topologie supposée par le défaut est celle que le dépôt déploie.
 * - **Redéploiement** : chaque redémarrage remettait tous les seaux à zéro,
 *   donc un déploiement était une fenêtre sans plafond.
 *
 * Le défaut était même DOUBLE dans un seul processus : la `Map` étant un champ
 * d'INSTANCE, tout `new SocketRateLimiter()` hors du singleton repartait d'un
 * seau neuf. Le cache ci-dessous est au MODULE, ce qui le ferme par
 * construction.
 *
 * ## Un seau par BUDGET, pas un par appelant
 *
 * `RateLimiter` porte son plafond et sa fenêtre dans sa configuration ; les
 * budgets de ce fichier en déclarent 48 jeux. Le cache est donc clé par
 * `keyPrefix` — l'identité d'un budget — et la clé passée au seau est celle de
 * l'ACTEUR. Le `keyPrefix` compose la clé Redis finale
 * (`ratelimit:<keyPrefix>:<acteur>`), soit exactement la forme que la `Map`
 * composait à la main.
 *
 * ## Le chargement est PARESSEUX, et ce n'est pas une optimisation
 *
 * `utils/rate-limiter` construit son journal AU CHARGEMENT
 * (`enhancedLogger.child(…)`), et ce module est importé par une centaine de
 * suites dont le double de `logger-enhanced` est PARTIEL. Un import en tête
 * ferait échouer celles-là avant leur premier témoin, sur une pile qui nomme
 * `rate-limiter.ts` et non le double fautif — c'est la raison, déjà écrite,
 * du même `require` paresseux dans `pair-notification-budget.ts` (#21078).
 */
function fabrique(): typeof import('./rate-limiter').createCustomRateLimiter {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  return (require('./rate-limiter') as typeof import('./rate-limiter')).createCustomRateLimiter;
}

let hostRedis: Redis | null = null;
let seaux = new Map<string, RateLimiter>();

/**
 * Le Redis dont les seaux portent le plafond de la grappe. Posé une fois au
 * montage de Socket.IO (`MeeshySocketIOHandler`), à côté de
 * `setPairNotificationBudgetRedis` : c'est le MÊME client, donc les mêmes clés
 * pour toutes les passerelles.
 *
 * Poser un hôte JETTE les seaux déjà construits : un `RateLimiter` garde son
 * magasin à vie, et le réutiliser contre un nouvel hôte compterait dans
 * l'ancien.
 *
 * Sans hôte posé (tests unitaires, scripts, démarrage avant le montage), le
 * repli est le magasin MÉMOIRE de `createCustomRateLimiter` — partagé par le
 * PROCESSUS, donc au moins exempt du défaut d'instance.
 *
 * **Il n'est PAS borné en taille**, contrairement à ce que cette phrase a
 * affirmé : `MemoryStore` n'a aucun plafond d'entrées, et sa seule éviction est
 * un balayage de la carte ENTIÈRE exécuté à chaque création de fenêtre. Retirer
 * le minuteur d'hygiène de cette classe n'a donc pas supprimé ce coût, il l'a
 * laissé là où il était — sur le chemin de la requête, en O(n) par fenêtre
 * neuve. Sans portée en production, qui pose un hôte ; mesuré et suivi par
 * #22180.
 */
export function setSocketRateLimiterRedis(redis: Redis | null): void {
  hostRedis = redis;
  seaux = new Map();
}

/** Repart de zéro — pour les témoins, et pour eux seuls. */
export function resetSocketRateLimiterBuckets(): void {
  hostRedis = null;
  seaux = new Map();
}

/**
 * Le seau d'un budget, ou `null` si on n'a pas pu le CONSTRUIRE.
 *
 * `fabrique()` charge un module qui construit son journal au chargement : la
 * construction peut donc LEVER. Sans ce `catch`, l'échec ne deviendrait pas le
 * fail-open que ce module déclare — il deviendrait une promesse REJETÉE qui
 * remonte dans un handler Socket.IO. Une unité qui annonce fail-open doit
 * l'être sur TOUS ses chemins d'échec, pas seulement sur celui que le magasin
 * signale proprement.
 */
let constructionSignalee = false;

function seau(config: RateLimitConfig): RateLimiter | null {
  const prefixe = config.keyPrefix || 'socket';
  const existant = seaux.get(prefixe);
  if (existant) return existant;

  try {
    const cree = fabrique()(
      { max: config.maxRequests, windowMs: config.windowMs, keyPrefix: prefixe },
      hostRedis ?? undefined
    );
    seaux.set(prefixe, cree);
    return cree;
  } catch (error) {
    // UNE PANNE TOTALE ET SILENCIEUSE EST LA PIRE DES DEUX.
    //
    // C'était le seul chemin du lot sans une ligne de journal, et le plus grave
    // à taire : un `require` qui lève retire le module du cache CJS, donc
    // chaque événement socket suivant le recharge et relève — tous les budgets
    // perdus, en permanence, sans une trace. Signalé UNE fois (un drapeau de
    // module), parce qu'un journal par événement serait sa propre inondation.
    if (!constructionSignalee) {
      constructionSignalee = true;
      logger.error('Socket rate limiter: seau introuvable, tous les budgets passent (fail-open)', error as Error);
    }
    return null;
  }
}

/**
 * La fenêtre qu'AUCUN magasin n'a chargée.
 *
 * `spend` la rend quand le seau est muet (panne du magasin,
 * `RATE_LIMIT_DISABLED`), et `giveBack` la refuse : un débit que le magasin n'a
 * pas compté ne se rend JAMAIS (#20795). Zéro ne peut pas collisionner avec une
 * vraie fenêtre, qui est un instant epoch en secondes.
 */
const WINDOW_NOT_COUNTED = 0;

const failOpen = (config: RateLimitConfig): RateLimitSpend => ({
  allowed: true,
  window: WINDOW_NOT_COUNTED,
  resetInMs: config.windowMs,
});

/**
 * Rate limiter for Socket.IO events — fenêtre FIXE, portée par Redis quand un
 * hôte est posé, par le magasin mémoire du processus sinon.
 */
export class SocketRateLimiter {
  /**
   * Check if a request is allowed under rate limits
   *
   * @param userId - User ID making the request
   * @param config - Rate limit configuration
   * @returns True if allowed, false if rate limited
   */
  async checkLimit(userId: string, config: RateLimitConfig): Promise<boolean> {
    return (await this.spend(userId, config)).allowed;
  }

  /**
   * `checkLimit`, qui DIT en plus quelle fenêtre il vient de charger (#21945).
   *
   * C'est la même opération — `checkLimit` en est la projection booléenne, pour
   * la douzaine de gestes qui n'ont rien à rendre. Un appelant qui peut avoir à
   * RENDRE son jeton passe par ici : l'identité de la fenêtre est la seule
   * chose qu'une seconde lecture ne peut pas reconstituer honnêtement.
   *
   * ## Redis absent ou en panne : FAIL-OPEN
   *
   * `consume` rend `null` quand le magasin n'a rien pu dire, et le geste PASSE.
   * C'est l'arbitrage des quatre autres budgets du dépôt
   * (`pair-notification-budget`, `contact-identifier-budget`,
   * `community-addition-budget`, `communitySalonAdmissionBudget`) : **un débit
   * est une borne d'ABUS, pas une garde d'autorisation.** Les refus d'accès
   * (appartenance, blocage, sourdine, permissions, protection du contenu)
   * restent en amont et ne dépendent d'aucun seau.
   *
   * La portée de ce fail-open est plus étroite qu'il n'y paraît : un hôte
   * ABSENT retombe sur le magasin mémoire (cf. `setSocketRateLimiterRedis`),
   * donc le plafond reste posé. Seule une panne d'un Redis JOIGNABLE (LOADING,
   * READONLY, OOM) ou `RATE_LIMIT_DISABLED` ouvre la porte — et
   * `rateLimitDisabled()` court-circuite sur `NODE_ENV=production`, donc la
   * seconde n'a de portée ni en production ni en staging. C'est tout de même
   * une surface que ce portage CRÉE : la `Map` y était immune.
   */
  async spend(userId: string, config: RateLimitConfig): Promise<RateLimitSpend> {
    const limiteur = seau(config);
    if (!limiteur) return failOpen(config);

    const info = await limiteur.consume(userId, 1);
    if (!info) return failOpen(config);

    // `reset` est un instant epoch en SECONDES, arrondi au PLAFOND par
    // `RateLimiter` : il sert donc à la fois d'identité de fenêtre (deux
    // fenêtres consécutives d'un même budget sont séparées par `windowMs`, donc
    // par au moins une seconde — jamais de collision) et de base du temps
    // restant, surestimé de moins d'une seconde. Un `retryAfter` surestimé fait
    // patienter un client une fraction de seconde de trop ; sous-estimé, il le
    // ferait réessayer dans un refus.
    const window = info.reset;
    const resetInMs = Math.max(0, window * 1000 - Date.now());
    const allowed = info.retryAfter === undefined;

    if (!allowed) {
      logger.warn('Socket.IO rate limit exceeded', {
        userId,
        key: `${config.keyPrefix || 'socket'}:${userId}`,
        max: config.maxRequests,
        resetIn: Math.ceil(resetInMs / 1000),
      });
    }

    return { allowed, window, resetInMs };
  }

  /**
   * Rend un jeton dépensé, quand l'écriture qu'il payait n'a pas eu lieu
   * (#21945) — le pendant de `spend`, sur le modèle `…Undoable` des budgets
   * d'admission (`spendCommunitySalonAdmissionUndoable`, #20740).
   *
   * `spentWindow` est l'identité rendue par `spend`, et le rendu est un NO-OP
   * dès qu'elle ne correspond plus à la fenêtre vivante : une fenêtre qui a
   * roulé n'a jamais compté ce jeton, le créditer la ferait partir en dette.
   * Même arbitrage que « un débit que Redis n'a pas compté ne se rend jamais »
   * (#20795) — un rendu échoue en rendant MOINS, jamais en rendant plus.
   *
   * ## La course de frontière, et pourquoi elle est assumée
   *
   * `peek` puis `release` sont deux allers-retours. Entre les deux, la fenêtre
   * peut rouler : le rendu créditerait alors la fenêtre NEUVE d'un jeton
   * qu'elle n'a pas chargé. La fenêtre a été lue à l'instant, donc l'intervalle
   * est de l'ordre d'un aller-retour Redis — et le coût d'un rendu en trop est
   * un jeton sur un budget de vingt. Le fermer demanderait un script Lua pour
   * ce seul rendu, donc une seconde sémantique de débit dans le paquet : le
   * dépôt a déjà assumé une relaxation strictement plus large sur ce même
   * magasin (la fenêtre FIXE, qui offre 2× le plafond à la frontière, #21078).
   */
  async giveBack(userId: string, config: RateLimitConfig, spentWindow: number): Promise<void> {
    if (spentWindow === WINDOW_NOT_COUNTED) return;

    const limiteur = seau(config);
    if (!limiteur) return;

    const vivante = await limiteur.peek(userId);
    if (!vivante) return;

    // LE MÊME DISCRIMINANT QUE `getRateLimitInfo`, ET IL MANQUAIT ICI.
    //
    // Sur une clé ABSENTE, `peek` rend `{ count: 0, resetAt: now }`, donc un
    // `reset` de `ceil(now / 1000)` qui ne décrit AUCUNE fenêtre. Quand
    // l'échéance morte tombait en milieu de seconde, ce `reset` fabriqué
    // ÉGALAIT `spentWindow` pendant le reste de la seconde, et la garde
    // d'identité laissait passer le rendu.
    //
    // Le discriminant est le COMPTE : un débit crée toujours sa fenêtre avec au
    // moins un jeton, donc `remaining === maxRequests` ne peut décrire qu'une
    // absence — ou un seau entièrement rendu, où il n'y a précisément plus rien
    // à rendre. Il était posé dans le LECTEUR cosmétique (`getRateLimitInfo`) et
    // pas dans l'ÉCRIVAIN, le seul des deux qui peut créer une dette.
    if (vivante.remaining >= config.maxRequests) return;

    if (vivante.reset !== spentWindow) return;

    await limiteur.release(userId, 1);
  }

  /**
   * Get rate limit info for a user
   *
   * @param userId - User ID
   * @param config - Rate limit configuration
   * @returns Rate limit status
   *
   * **Une QUESTION, qui n'écrit rien** : elle passe par `RateLimiter.peek`, et
   * non par un `consume` de coût nul — sur une clé absente, `INCRBY key 0` la
   * CRÉE et lui fait poser une fenêtre (#21078). C'est ce qui permet à
   * `checkSocketRateLimit` de composer son refus sans consommer un second
   * jeton.
   *
   * `count` est RECONSTITUÉ depuis `remaining`, que le magasin borne à zéro :
   * au-dessus du plafond il vaut donc `maxRequests`, et non le compte réel. Le
   * seul lecteur du dépôt en lit `resetIn`, que cette borne ne touche pas.
   */
  async getRateLimitInfo(userId: string, config: RateLimitConfig): Promise<{
    count: number;
    remaining: number;
    resetTime: number;
    resetIn: number;
  }> {
    const vide = (): { count: number; remaining: number; resetTime: number; resetIn: number } => ({
      count: 0,
      remaining: config.maxRequests,
      resetTime: Date.now() + config.windowMs,
      resetIn: config.windowMs,
    });

    const limiteur = seau(config);
    if (!limiteur) return vide();

    const info = await limiteur.peek(userId);
    if (!info) return vide();

    // AUCUNE FENÊTRE VIVANTE N'A UN COMPTE NUL — et c'est le discriminant.
    //
    // Sur une clé absente, le magasin répond `{ count: 0, resetAt: now }` pour
    // dire « rien ici », pas « une fenêtre qui se termine à l'instant ». Prise
    // au pied de la lettre, cette réponse rendait un `resetIn` de quelques
    // centaines de millisecondes — l'arrondi au plafond de `reset` — là où
    // l'appelant attend la fenêtre ENTIÈRE. Un débit crée toujours sa fenêtre
    // avec au moins un jeton, donc `remaining === maxRequests` ne peut décrire
    // qu'une absence (ou un seau entièrement rendu, qui est aussi un budget
    // intact : `resetIn` n'y est lu par personne, un refus étant impossible).
    const resetTime = info.reset * 1000;
    const resetIn = Math.max(0, resetTime - Date.now());
    if (resetIn === 0 || info.remaining >= config.maxRequests) return vide();

    return {
      count: Math.max(0, config.maxRequests - info.remaining),
      remaining: info.remaining,
      resetTime,
      resetIn,
    };
  }

  /**
   * Reset rate limit for a specific user and event
   *
   * @param userId - User ID
   * @param config - Rate limit configuration
   */
  async reset(userId: string, config: RateLimitConfig): Promise<void> {
    const limiteur = seau(config);
    if (!limiteur) return;

    // `RateLimiter.reset` est le seul de ses chemins SANS `try/catch` : il
    // propage une panne du magasin. Cette classe annonce fail-open sur tous ses
    // chemins d'échec, et deux harnais appellent `reset` SANS l'attendre — un
    // rejet y deviendrait une promesse détachée non gardée, donc un process
    // terminé sous Node 22 (`void p` du CLAUDE.md). On avale en le disant.
    try {
      await limiteur.reset(userId);
    } catch (error) {
      logger.warn('Socket rate limiter reset error', { error: (error as Error).message });
    }
  }

  /**
   * Jette les seaux du processus.
   *
   * Ses seuls appelants sont des harnais (`afterEach` de sept suites) : le
   * magasin n'étant plus un champ d'instance, c'est le cache de MODULE qu'il
   * faut vider pour qu'une suite reparte de zéro — une ressource de processus a
   * besoin d'un réarmement EXPLICITE là où un champ d'instance se renouvelait
   * avec son objet. Il ne garde plus aucun minuteur à arrêter : les fenêtres
   * s'effacent par leur durée de vie, dans Redis comme dans le magasin mémoire.
   */
  destroy(): void {
    seaux = new Map();
  }
}

/**
 * #17952 — le budget `call:signal` est tenu PAR SOCKET : un appareil du compte
 * qui inonde de signaux ne fait jamais refuser la réponse SDP d'un autre.
 */
export function callSignalBudgetId(userId: string, socketId: string): string {
  return `${userId}:${socketId}`;
}

/**
 * Helper function to check rate limit and emit error if exceeded
 *
 * @param socket - Socket.IO socket
 * @param userId - User ID
 * @param config - Rate limit configuration
 * @param rateLimiter - Rate limiter instance
 * @param errorEvent - Event to emit on rate limit exceeded
 * @returns True if allowed, false if rate limited
 *
 * ## Le canal et la charge sont tenus au CONTRAT (#18655)
 *
 * Ce site a longtemps pris le `Socket` NU de socket.io (`DefaultEventsMap`,
 * donc `emit(ev: string, ...args: any[])`) avec `errorEvent: string` — c'est
 * exactement la famille que `typed-socket.ts` existe pour fermer, et que
 * `sweepRawServerEmitters` ne voyait pas : son discriminant ne cherche que
 * `Server`.
 *
 * Ce que l'absence de porte laissait passer : un `retryAfter` à la RACINE de la
 * charge, qu'aucun contrat ne déclare et qu'aucun des trois clients ne lit. Il
 * vit désormais dans `details`, le champ que `CallError` porte pour cela —
 * rétrocompatible, puisque personne ne le lisait d'un côté comme de l'autre.
 *
 * Les sept appelants passent tous `CALL_EVENTS.ERROR` : le paramètre nomme donc
 * ce seul canal plutôt qu'une union, et le couple est vérifié au site d'appel.
 */
export async function checkSocketRateLimit(
  socket: Socket,
  userId: string,
  config: RateLimitConfig,
  rateLimiter: SocketRateLimiter,
  errorEvent: typeof SERVER_EVENTS.CALL_ERROR = SERVER_EVENTS.CALL_ERROR
): Promise<boolean> {
  const allowed = await rateLimiter.checkLimit(userId, config);

  if (!allowed) {
    const info = await rateLimiter.getRateLimitInfo(userId, config);
    const retryAfterSeconds = Math.ceil(info.resetIn / 1000);
    const refusal: CallError = {
      code: CALL_ERROR_CODES.RATE_LIMIT_EXCEEDED,
      message: `Too many requests. Please try again in ${retryAfterSeconds} seconds`,
      details: { retryAfter: retryAfterSeconds },
    };
    socket.emit(errorEvent, refusal);
  }

  return allowed;
}

/**
 * Create a singleton rate limiter instance
 */
let rateLimiterInstance: SocketRateLimiter | null = null;

export function getSocketRateLimiter(): SocketRateLimiter {
  if (!rateLimiterInstance) {
    rateLimiterInstance = new SocketRateLimiter();
    logger.info('✅ Socket.IO rate limiter initialized');
  }
  return rateLimiterInstance;
}
