/**
 * Socket.IO Rate Limiter — borne les événements Socket.IO (correctif CVE-002).
 *
 * ## Où vit la fenêtre, et depuis quand (#21946)
 *
 * Elle vit dans REDIS quand un hôte est posé (`setSocketRateLimitRedis`, au
 * démarrage), donc le plafond est celui de la GRAPPE : les mêmes clés pour
 * toutes les passerelles, et un redéploiement ne remet aucun seau à zéro.
 *
 * Elle vit AUSSI, toujours, dans une `Map` de cette instance — et un geste est
 * refusé dès que l'une des deux couches est pleine. Ce n'est pas une
 * redondance : c'est la DÉGRADATION du seau. Quand Redis répond, son compte
 * majore toujours le local (il compte ce processus plus les autres), donc c'est
 * lui qui décide ; quand il se tait, le plafond du PROCESSUS tient la garde au
 * lieu de disparaître. Un seau qui borne l'épuisement de ressource ne peut pas
 * être fail-open comme celui qui borne le spam d'une notification (#21078) :
 * là-bas laisser passer coûte une bannière, ici un processus. Détail et
 * arbitrage : `socket-rate-limit-cluster.ts`.
 *
 * Jusqu'à ce lot, la `Map` d'instance était le SEUL magasin — un redéploiement
 * vidait tous les seaux, et « 20 envois par minute » vaudrait 20·N le jour où
 * l'on déploie N passerelles (le dépôt en déploie UNE : cf.
 * `socket-rate-limit-cluster.ts`) — et l'en-tête de ce fichier
 * annonçait pourtant un Redis qu'aucun chemin n'empruntait. Deux autres
 * commentaires le redisaient. Un commentaire qui ÉNONCE une contrainte est une
 * affirmation, et celle-ci se relisait comme une garde de grappe déjà posée,
 * donc comme une raison de ne pas regarder.
 */

import type { MeeshySocket as Socket } from '../socketio/typed-socket';
import { REACTION_SYNC_BUDGET, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { CALL_ERROR_CODES } from '@meeshy/shared/types/call-error-codes';
import type { CallError } from '@meeshy/shared/types/video-call';
import { logger } from './logger.js';
import { guardedInterval } from './guarded-timer.js';
import {
  peekClusterWindow,
  releaseClusterWindow,
  resetClusterWindow,
  socketRateWindowKey,
  socketRateWindowStart,
  spendClusterWindow,
} from './socket-rate-limit-cluster.js';

export interface RateLimitConfig {
  maxRequests: number;
  windowMs: number;
  keyPrefix?: string;
}

interface RateLimitEntry {
  count: number;
  resetTime: number;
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
  /**
   * Le magasin PARTAGÉ a-t-il compté ce jeton (#21946, audit adversarial) ?
   *
   * `false` quand la couche de grappe s'est tue — pas d'hôte, panne,
   * `RATE_LIMIT_DISABLED`, ou échéance dépassée. Un rendu doit alors sauter la
   * grappe : relâcher là où RIEN n'a été compté crédite le jeton d'une AUTRE
   * passerelle, et le plafond de grappe dérape au-dessus de ce qu'il annonce.
   *
   * C'est la doctrine que ce fichier cite déjà pour `giveBack` — « un débit que
   * le magasin n'a pas compté ne se rend jamais » (#20795) — appliquée à la
   * couche que le portage vient d'ajouter. Sans ce bit, `giveBack` ne pouvait
   * pas la respecter : rien dans le verdict ne disait ce que la grappe avait
   * fait.
   */
  readonly clusterCounted: boolean;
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
  /**
   * L'ALLOCATION DES DÉPARTS QUI N'ONT RIEN QUITTÉ (#23404) — elle borne le
   * RENDU du seau ci-dessus, jamais ce qui est servi.
   *
   * `call:force-leave` est le pré-vol de nettoyage de zombie qu'iOS émet avant
   * CHAQUE appel sortant (`CallOutgoingDial.swift`, dont le commentaire dit
   * « idempotent, no-op si pas de zombie ») : **le no-op y est le cas NOMINAL**,
   * et il payait un jeton sur le seau de 20 qui sert aussi à TERMINER l'appel.
   * `call:leave` sur un participant déjà parti est de la même forme.
   *
   * Le chiffre est DÉRIVÉ du besoin, jamais un multiple du seau (#23402, dont
   * l'allocation est descendue de 18 à 6 pour cette raison) : `CALL_INITIATE`
   * borne les appels sortants à 5 par minute, donc les pré-vols à 5, et chaque
   * appel commencé peut rendre un `call:leave` no-op — 5 + 5. Ce que le rendu
   * dispense de payer est UNE lecture indexée par unité (le `findMany` des
   * appels actifs d'une conversation, qui en porte zéro ou un), à comparer aux
   * ~4 800 de #23402 : c'est le bas de la famille.
   */
  CALL_LEAVE_NOOP: {
    maxRequests: 10,
    windowMs: 60000, // 1 minute — la MÊME fenêtre que le seau qu'elle borne
    keyPrefix: 'socket:call:leave:noop'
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
  /**
   * L'ALLOCATION DES GESTES D'ENREGISTREMENT SANS EFFET (#23405) — elle borne
   * le RENDU du seau ci-dessus, jamais ce qui est servi.
   *
   * `_NOOP` et non `_REPLAY`, et la nuance est celle de #23404 : **aucun rejeu
   * automatique n'existe côté client** — le SDK iOS traite l'échéance comme un
   * refus et ne réémet pas (`MessageSocketManager+CallRecording.swift`). La
   * population est le double-appui d'interface et un second appareil qui fait
   * écho, pas un rejeu prescrit. Sévérité : piège armé, pas panne mesurée.
   *
   * Le chiffre est DÉRIVÉ, non arrondi : la fenêtre de consentement vaut 30 s
   * (`CALL_RECORDING_CONSENT_TIMEOUT_MS`), donc au plus DEUX fils de
   * consentement aboutissent dans la minute de ce seau, et un participant n'y
   * émet que deux gestes duplicables par fil — son consentement et son arrêt.
   * Deux fils × deux gestes = **4 doublons par minute**, ce qui couvre la
   * population entière du défaut : un utilisateur qui dépasse quatre
   * double-appuis par minute n'est plus le cas nominal.
   */
  CALL_RECORDING_NOOP: {
    maxRequests: 4,
    windowMs: 60000, // la MÊME fenêtre que le seau qu'elle borne
    keyPrefix: 'socket:call:recording:noop'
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
   * divergeraient au premier ajustement. Seul le PRÉFIXE de clé reste ici.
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
  /**
   * #23402 — L'ALLOCATION DE REJEU D'UNE DÉCLARATION DE CAPTURE : combien de
   * fois, par acteur et par conversation et par minute, une déclaration dont
   * l'avis était DÉJÀ écrit peut être rendue gratuite.
   *
   * Même rôle que `MESSAGE_SEND_REPLAY` (#21945) et `REACTION_*_REPLAY`
   * (#22036), et même raison de ne pas s'en passer : un rendu INCONDITIONNEL
   * ferait d'un rejeu une suite de lectures gratuite et sans plafond.
   *
   * Dimensionnée sur le besoin ÉNONCÉ, et sur rien de plus : le contrat client
   * prescrit **UN** rejeu — socket, puis repli REST au même `captureId`
   * (`ContentCaptureService` iOS, `ContentCaptureReporter` Android). Six
   * déclarations par minute, chacune rejouée une fois : **six**.
   *
   * **Le premier jet disait 18 (6 × 3) et sa justification était fausse sur
   * deux points mesurables** — un audit adversarial les a relevés :
   *
   * 1. elle invoquait « le limiteur global de 300 req/min par IP » comme filet.
   *    `registerGlobalRateLimiter` est un plugin **Fastify** : il ne gouverne
   *    que les routes HTTP. Le transport NOMINAL de la déclaration est
   *    l'événement socket (le REST est le repli), et il n'existe **aucun**
   *    throttle global au niveau socket — mesuré : pas un `io.use`, pas un
   *    `socket.use`, pas un `onAny` dans `src/socketio/`. Le seau par (acteur,
   *    conversation) est donc le SEUL plafond de ce chemin.
   * 2. elle invoquait « la même forme que le 20 → 80 de #21945 et le 30 → 120
   *    de #22036 ». Même forme, **pas même coût** : ce qui compte est
   *    *requêtes × lectures par requête*, et une déclaration de capture lit
   *    jusqu'à cinquante messages (`CONTENT_CAPTURE_MAX_MESSAGES`), chacun jugé
   *    par `readerMayReadMessage` à quatre lectures — deux ordres de grandeur
   *    au-dessus des deux lots cités.
   *
   * CE QU'ELLE OUVRE : le plafond du chemin passe, par acteur et par
   * conversation et par minute, de **6** à **12** — 6 déclarations écrivantes
   * plus 6 rejeux dispensés. Un doublement, pas un quadruplement, et il couvre
   * intégralement le symptôme de #9617 (trois captures sur réseau instable =
   * 3 écritures + 3 rejeux rendus = 3 jetons). La marge de confort du premier
   * jet n'était pas gratuite : elle se payait en lectures de base.
   *
   * Un seul seau, là où les réactions en ont deux : une déclaration de capture
   * n'a pas de SENS opposé à préserver — il n'existe pas de « décapture ».
   */
  MESSAGE_CAPTURE_REPLAY: {
    maxRequests: 6,
    windowMs: 60000,
    keyPrefix: 'socket:message:capture:replay'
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
  // #26256 — `peeking:start` : réémis toutes les 10 s tant que l'aperçu reste à
  // l'écran (6/min), plus une émission par aperçu ouvert. Un seau à part : un
  // aperçu ne doit pas manger le budget des vraies ouvertures.
  CONVERSATION_PEEKING: {
    maxRequests: 60,
    windowMs: 60000,
    keyPrefix: 'socket:peeking'
  },
  // #26256 — les annonces NEUVES, par compte ET par conversation : chacune atteint
  // tous les membres connectés, qu'ils soient dix ou dix mille. Un relais n'en
  // dépense pas, un arrêt non plus ; au-delà, l'épiage se tait jusqu'au battement
  // suivant. La clé est composée par l'appelant.
  CONVERSATION_PEEKING_ANNOUNCED: {
    maxRequests: 10,
    windowMs: 60000,
    keyPrefix: 'socket:peeking-announced'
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
 * Le limiteur de débit des événements Socket.IO — fenêtre de GRAPPE quand un
 * hôte Redis est posé, fenêtre de PROCESSUS en dégradation. Cf. l'en-tête du
 * fichier.
 */
export class SocketRateLimiter {
  private limits: Map<string, RateLimitEntry> = new Map();
  private cleanupInterval: NodeJS.Timeout;

  constructor() {
    // Clean up expired entries every minute. unref: ce timer d'hygiène ne
    // doit jamais maintenir le process en vie (jest/outillage) — même
    // pattern que les intervals de CallEventsHandler/NotificationService.
    this.cleanupInterval = guardedInterval({ name: 'socket-rate-limiter-cleanup', everyMs: 60000, logger, run: () => {
      this.cleanup();
    } });
    this.cleanupInterval.unref?.();
  }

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
   */
  async spend(userId: string, config: RateLimitConfig): Promise<RateLimitSpend> {
    const now = Date.now();
    const windowStart = socketRateWindowStart(now, config.windowMs);
    const resetTime = windowStart + config.windowMs;
    const resetInMs = Math.max(0, resetTime - now);
    const key = this.localKey(config, userId, windowStart);

    // La couche LOCALE compte d'abord, et compte TOUJOURS : c'est elle qui
    // tient le plafond quand le magasin partagé se tait, et son compteur est
    // alors déjà chaud — la dégradation n'ouvre aucune fenêtre de grâce.
    const entry = this.limits.get(key) ?? { count: 0, resetTime };
    entry.count++;
    this.limits.set(key, entry);
    const localAllowed = entry.count <= config.maxRequests;

    const cluster = await spendClusterWindow(config, userId, windowStart);
    const allowed = localAllowed && (cluster?.allowed ?? true);

    if (!allowed) {
      logger.warn('Socket.IO rate limit exceeded', {
        userId,
        key,
        count: entry.count,
        max: config.maxRequests,
        resetIn: Math.ceil(resetInMs / 1000),
        // Lequel des deux plafonds a refusé : sans cela, un refus de grappe et
        // un refus de processus se lisent pareil dans le journal, et on ne peut
        // pas savoir si Redis répondait.
        portee: cluster ? (cluster.allowed ? 'processus' : 'grappe') : 'processus (magasin muet)'
      });
    }

    return { allowed, window: windowStart, resetInMs, clusterCounted: cluster !== null };
  }

  /**
   * La clé LOCALE porte la fenêtre, comme celle du magasin partagé : les deux
   * couches doivent nommer la même fenêtre, sans quoi `giveBack` créditerait
   * l'une et pas l'autre.
   */
  private localKey(config: RateLimitConfig, userId: string, windowStart: number): string {
    return `${config.keyPrefix || 'socket'}:${socketRateWindowKey(userId, windowStart)}`;
  }

  /**
   * Rend un jeton dépensé, quand l'écriture qu'il payait n'a pas eu lieu
   * (#21945) — le pendant de `spend`, sur le modèle `…Undoable` des budgets
   * d'admission (`spendCommunitySalonAdmissionUndoable`, #20740).
   *
   * `spentWindow` est l'identité rendue par `spend`, et le rendu est un NO-OP
   * dès qu'elle ne correspond plus à l'entrée vivante : une fenêtre qui a roulé
   * n'a jamais compté ce jeton, le créditer la ferait partir en dette. Même
   * arbitrage que « un débit que Redis n'a pas compté ne se rend jamais »
   * (#20795) — un rendu échoue en rendant MOINS, jamais en rendant plus.
   *
   * `async` par contrat, non par besoin : le magasin est une `Map` d'instance
   * aujourd'hui (#21946 le porte dans Redis), et un appelant qui attend déjà
   * `spend` ne doit pas changer de forme ce jour-là.
   */
  async giveBack(userId: string, config: RateLimitConfig, spent: RateLimitSpend): Promise<void> {
    // Une fenêtre qui a roulé n'a plus de jeton à rendre : la créditer
    // mordrait sur la fenêtre SUIVANTE, qui n'a jamais compté ce geste.
    if (socketRateWindowStart(Date.now(), config.windowMs) !== spent.window) return;

    const entry = this.limits.get(this.localKey(config, userId, spent.window));
    if (entry && entry.count > 0) entry.count--;

    // On ne relâche la GRAPPE que si elle a compté. Prendre le débit entier
    // plutôt que sa seule fenêtre est ce qui rend cette garde possible : un
    // numéro de fenêtre ne dit pas ce que le magasin partagé a fait.
    if (spent.clusterCounted) await releaseClusterWindow(config, userId, spent.window);
  }

  /**
   * Get rate limit info for a user
   *
   * @param userId - User ID
   * @param config - Rate limit configuration
   * @returns Rate limit status
   */
  async getRateLimitInfo(userId: string, config: RateLimitConfig): Promise<{
    count: number;
    remaining: number;
    resetTime: number;
    resetIn: number;
  }> {
    const now = Date.now();
    const windowStart = socketRateWindowStart(now, config.windowMs);
    const resetTime = windowStart + config.windowMs;

    const local = this.limits.get(this.localKey(config, userId, windowStart));
    const localCount = local?.count ?? 0;

    // On sert le plus CONTRAINT des deux comptes — celui qui décide. Le compte
    // de grappe se dérive de `remaining`, borné à zéro par le magasin : il ne
    // peut donc pas dépasser le plafond, là où le local le peut.
    const cluster = await peekClusterWindow(config, userId, windowStart);
    const count = cluster
      ? Math.max(localCount, config.maxRequests - cluster.remaining)
      : localCount;

    return {
      count,
      remaining: Math.max(0, config.maxRequests - count),
      resetTime,
      resetIn: Math.max(0, resetTime - now)
    };
  }

  /**
   * Reset rate limit for a specific user and event
   *
   * @param userId - User ID
   * @param config - Rate limit configuration
   */
  async reset(userId: string, config: RateLimitConfig): Promise<void> {
    const windowStart = socketRateWindowStart(Date.now(), config.windowMs);
    // L'EFFACEMENT LOCAL PRÉCÈDE LE PREMIER `await`, et c'est une propriété,
    // pas un ordre d'écriture : une dizaine de sites (tous des témoins)
    // appellent `reset(...)` sans l'attendre, et comptaient sur son effet
    // synchrone quand elle en avait un. Déplacer cette ligne APRÈS l'`await`
    // les laisserait compter dans un seau qu'ils croient vide — sans
    // qu'aucun d'eux ne rougisse, puisque la promesse finit par se résoudre.
    this.limits.delete(this.localKey(config, userId, windowStart));
    await resetClusterWindow(config, userId, windowStart);
  }

  /**
   * Clean up expired entries
   */
  private cleanup(): void {
    const now = Date.now();
    let cleaned = 0;

    for (const [key, entry] of this.limits.entries()) {
      if (now >= entry.resetTime) {
        this.limits.delete(key);
        cleaned++;
      }
    }

    if (cleaned > 0) {
      logger.debug('Socket rate limiter cleanup', {
        cleaned,
        remaining: this.limits.size
      });
    }
  }

  /**
   * Destroy the rate limiter and clean up resources
   */
  destroy(): void {
    clearInterval(this.cleanupInterval);
    this.limits.clear();
  }

  /**
   * Get total number of tracked users
   */
  getTrackedCount(): number {
    return this.limits.size;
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
 *
 * ## Ce paramètre déclare la classe ENTIÈRE, et c'est la forme FORTE (#22161)
 *
 * Il n'appelle qu'une méthode (`spend`), donc le réflexe est de le narrower en
 * `Pick<SocketRateLimiter, 'spend'>`. **Ce réflexe est faux ici, et il a été
 * tenté puis mesuré :**
 *
 * `SocketRateLimiter` porte quatre membres PRIVÉS (`limits`, `cleanupInterval`,
 * `localKey`, `cleanup`). Son type est donc NOMINAL : aucun objet littéral ne
 * le satisfait, **même complet sur les sept méthodes publiques** —
 * `TS2739: ... is missing the following properties from type
 * 'SocketRateLimiter': limits, cleanupInterval, localKey, cleanup`. Déclarer la
 * classe EXIGE la vraie instance (ou un cast, que le cliquet refuse).
 *
 * Un `Pick<…>` est au contraire STRUCTUREL : il accepte un littéral d'UNE
 * méthode, et la bivariance autorise ce littéral à ignorer `config`. Mesuré :
 *
 * ```ts
 * const muet: Pick<SocketRateLimiter, 'spend'> = {
 *   spend: async () => ({ allowed: true, window: 0, resetInMs: 0, clusterCounted: false }),
 * };            // tsc VERT — un limiteur qui autorise TOUT SEAU, sans cast
 * ```
 *
 * > **Un port étroit n'est pas toujours plus fort qu'une surface large.** Quand
 * > le type large est NOMINAL, le déclarer INTERDIT tout double écrit à la
 * > main ; le narrower échange cette interdiction contre une liste de méthodes,
 * > et ouvre le limiteur muet. Le narrowing est un resserrement de CONTRAT et un
 * > relâchement de GARDE, et seul le second compte sur un seau de débit.
 *
 * Les dix surfaces d'appel voisines déclarent bien
 * `Pick<SocketRateLimiter, 'checkLimit'>`, et c'est délibéré : leurs suites
 * PILOTENT le refus (`mockResolvedValueOnce(false)`), ce qu'un port structurel
 * rend possible et la classe nominale interdirait. Les deux régimes coexistent
 * par décision, et le cliquet gèle lequel s'applique où.
 *
 * Cliquet : `__tests__/security/socket-limiter-dependency-port-ratchet.test.ts`
 * — il gèle les trois sites NOMINAUX et rougit si l'un est affaibli en port
 * structurel.
 */
/**
 * LE REFUS D'UN SEAU PLEIN, COMPOSÉ À UN SEUL ENDROIT (#23404).
 *
 * Extrait de `checkSocketRateLimit` pour que les handlers qui dépensent leur
 * seau de façon RENDABLE (`spendCallLeaveBudget`) composent le MÊME refus que
 * les sept appelants de la forme booléenne. Une seconde rédaction du refus
 * divergerait au premier champ ajouté — et c'est `details.retryAfter`, en
 * SECONDES, que les clients lisent.
 */
export function emitSocketRateLimitRefusal(
  socket: Socket,
  resetInMs: number,
  errorEvent: typeof SERVER_EVENTS.CALL_ERROR = SERVER_EVENTS.CALL_ERROR
): void {
  const retryAfterSeconds = Math.max(1, Math.ceil(resetInMs / 1000));
  const refusal: CallError = {
    code: CALL_ERROR_CODES.RATE_LIMIT_EXCEEDED,
    message: `Too many requests. Please try again in ${retryAfterSeconds} seconds`,
    details: { retryAfter: retryAfterSeconds },
  };
  socket.emit(errorEvent, refusal);
}

export async function checkSocketRateLimit(
  socket: Socket,
  userId: string,
  config: RateLimitConfig,
  rateLimiter: SocketRateLimiter,
  errorEvent: typeof SERVER_EVENTS.CALL_ERROR = SERVER_EVENTS.CALL_ERROR
): Promise<boolean> {
  // `spend` plutôt que `checkLimit` + `getRateLimitInfo` : la SECONDE lecture
  // ne pouvait pas dire si elle regardait la même fenêtre que le refus
  // (#21945), et sur une frontière de fenêtre elle annonçait un délai pris
  // dans la fenêtre SUIVANTE. `ReactionHandler` avait déjà retiré ce motif
  // pour cette raison ; ce site-là le portait encore pour sept appelants.
  const { allowed, resetInMs } = await rateLimiter.spend(userId, config);

  if (!allowed) emitSocketRateLimitRefusal(socket, resetInMs, errorEvent);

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
