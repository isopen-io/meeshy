/**
 * Location Handler
 * Handles live location sharing events.
 *
 * Real-time only — no Prisma persistence (no Location model in schema).
 * Validates participant membership, then broadcasts to conversation room.
 *
 * ─── Le registre des sessions ────────────────────────────────────────────────
 *
 * « Real-time only » ne veut pas dire « sans état ». Tant que le handler n'a
 * gardé AUCUNE trace des partages en cours, `location:live-stopped` n'était émis
 * que par un `location:live-stop` EXPLICITE, et trois fins de vie n'en
 * produisaient donc aucun :
 *
 *   1. le socket du partageur meurt (arrêt forcé, crash, perte de réseau) — les
 *      pairs gardent une épingle qui se présente comme vivante, figée sur la
 *      dernière position connue, jusqu'à `expiresAt` : **jusqu'à 8 heures**
 *      (`durationMinutes` ≤ 480). Sur une fonction dont le contrat entier est
 *      « voici où je suis MAINTENANT », c'est un défaut de sécurité avant d'être
 *      un défaut d'affichage ;
 *   2. le terme lui-même — `expiresAt` était calculé, expédié, puis oublié : un
 *      indice que le serveur n'appliquait jamais ;
 *   3. et faute d'état, `socket.to(room)` ne touchant que les sockets présents à
 *      l'instant du départ, un participant qui ouvre la conversation ENSUITE
 *      n'apprenait jamais l'existence du partage.
 *
 * Le registre tient une entrée par `(conversationId, userId)` — un compte ne
 * partage qu'une position par conversation, et c'est le DERNIER appareil à
 * l'avoir démarrée qui en est propriétaire. Il est borné par le nombre de
 * partageurs connectés : la déconnexion ferme l'entrée, qui est donc son propre
 * ramasse-miettes.
 *
 * Une session INCONNUE n'est jamais une session TERMINÉE. Après un redémarrage
 * de la passerelle le registre est vide alors que des partages tournent : leurs
 * `live-update` continuent d'être relayés. Couper sur « pas d'entrée » ferait
 * mourir tout partage en cours à chaque déploiement.
 *
 * `conversation:leave` ne retracte RIEN, à l'inverse de la frappe : côté client
 * il signifie « j'ai quitté cet écran », pas « j'ai quitté le groupe » — un
 * partage légitimement poursuivi en arrière-plan y perdrait la vie.
 *
 * ─── La quatrième fin de vie : la CLÔTURE du fil ─────────────────────────────
 *
 * Les trois fins ci-dessus sont celles du PARTAGE. Il en manquait une, et c'est
 * celle du CONTENEUR : `Conversation.closedAt` est documenté par « Conversation
 * closed for all — no one can write, messages stay readable », et fermer
 * n'éteignait aucun partage en cours du fil fermé.
 *
 * Le coût est exactement celui que l'en-tête chiffre déjà pour le socket mort,
 * aggravé d'un cran : les clients RETIRENT la conversation de leur cache sur
 * `conversation:closed` (web `use-socket-cache-sync`, iOS `SocialSocketManager`),
 * si bien que l'épingle survivait dans un fil que son propriétaire ne peut même
 * plus ouvrir pour l'arrêter — jusqu'à huit heures, sans recours.
 *
 * `endSessionsForClosedConversation` n'invente AUCUN mécanisme : elle avance le
 * terme à MAINTENANT et diffuse le retrait, c'est-à-dire qu'elle fait de la
 * clôture une expiration anticipée. Toutes les propriétés du terme sont donc
 * déjà écrites et déjà gardées — les `live-update` d'après sont tus par la borne
 * de `handleLiveLocationUpdate`, le rattrapage saute l'entrée, et la
 * déconnexion la ramasse sans rediffuser une fin déjà annoncée.
 *
 * ─── La cinquième : la fin de l'APPARTENANCE ────────────────────────────────
 *
 * La quatrième est la mort du conteneur. Reste celle qui ne tue NI le partage NI
 * le conteneur, mais en sort le partageur : quitter, être banni, être retiré par
 * un modérateur, supprimer le fil pour soi. Le fil VIT, les autres membres
 * restent dans la room — et le partage y survivait.
 *
 * Son coût est celui de la clôture, obtenu par le chemin inverse. Là, le fil
 * disparaissait des écrans avec, dedans, l'unique commande d'arrêt. Ici l'écran
 * disparaît de la même façon, mais la commande est déjà morte AVANT :
 * `handleLiveLocationStop` commence par `_resolveParticipantId`, qui exige
 * `isActive: true`. La sortie fait donc taire le SEUL verbe capable de retirer
 * l'épingle, et il tombe en silence — un `return` sans callback ni erreur. La
 * position réelle du sortant restait affichée au groupe qui vient de l'exclure,
 * figée sur sa dernière valeur (les `live-update` d'après butent sur la même
 * garde), jusqu'à huit heures. Son appareil, lui, garde son GPS allumé, et
 * aucune rétractation n'y change rien (#23727).
 *
 * `endSessionsForDepartedMember` n'invente pas davantage : même avance du terme,
 * mais sur UNE entrée — le fil vit, et les partages des membres restants avec
 * lui. Elle est appelée par `socketio/endConversationMembership.ts`, le point de
 * convergence des quatre chemins de sortie, AVANT que les sockets du partant ne
 * quittent la room, parce que la diffusion vise cette room (et non pour couper
 * un GPS : voir son doc-comment, et #23727).
 *
 * ─── LE BLOCAGE : un FILTRE D'ANNONCE, et rien d'autre (#16745) ────────────
 *
 * `LiveLocationSession.blockRelated` ne gouverne que `started` et `updated` —
 * les deux événements qui RÉVÈLENT une coordonnée — et seulement comme liste
 * d'EXCLUSION ; **les RÉTRACTATIONS ne sont pas filtrées du tout.** La
 * doctrine entière, et pourquoi une rétractation ne se filtre pas, vit avec la
 * classe qui porte le blocage : **en-tête de `liveLocationBlockCut.ts`**.
 *
 * ─── CE QUE CET INVARIANT COUVRE, DEPUIS #21081 ─────────────────────────────
 *
 * **La grappe entière.** Il était LOCAL AU NŒUD, et #16800 l'écrivait ici
 * depuis sa pose : l'exclusion se composait depuis `userSockets`, une `Map` par
 * processus, quand `io.to(room).emit(...)` traverse les instances. Avec une
 * SECONDE passerelle, un pair bloqué attaché au nœud B aurait reçu une annonce
 * du nœud A — **une coordonnée GPS vivante**, la plus sensible des quatre
 * charges de cette famille. Le pronostic de cette note était juste, et c'est
 * pourquoi la garde ne pouvait pas attendre : « elle s'armerait par une
 * opération d'INFRASTRUCTURE, sans qu'un témoin rougisse ».
 *
 * Elle se compose de ROOMS PERSONNELLES (`liveLocationPersonalRooms`), que
 * chaque nœud résout CHEZ LUI, **et ce handler ne reçoit plus `userSockets` du
 * tout** : la carte n'avait d'autre usage, donc la retirer rend la régression
 * structurellement impossible plutôt qu'interdite.
 *
 * ─── ET LES FINS DE VIE TRAVERSENT LA GRAPPE DEPUIS #23711 ──────────────────
 *
 * #23600 a miroité le registre en LECTURE ; l'ÉCRITURE restait par nœud, si
 * bien que les fins de vie qui n'arrivent PAS par la socket du partageur ne
 * touchaient que la carte du nœud qui reçoit le verbe. Un canal
 * (`socketio/liveLocationStopRelay.ts`, `serverSideEmit`) porte désormais
 * l'ordre à l'hôte, en trois formes — l'arrêt explicite ferme EN SILENCE, la
 * clôture et la sortie DIFFUSENT.
 *
 * **Les CINQ écrivains de ce registre y sont statués un par un**, dont les deux
 * qui restent dehors avec leur raison : `handleSocketDisconnecting` (le socket
 * mort EST local) et `cutPair` (un FILTRE, pas une fin de vie — #23722). Ce qui
 * reste par nœud du côté du DÉPART est #23721.
 */

import type { MeeshySocket as Socket } from '../typed-socket';
import type { MeeshyIOServer as SocketIOServer } from '../typed-socket';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { SERVER_EVENTS, ROOMS } from '@meeshy/shared/types/socketio-events';
import type {
  SocketIOResponse,
  LocationLiveStartData,
  LocationLiveStartedEventData,
  LocationLiveUpdateData,
  LocationLiveUpdatedEventData,
  LocationLiveStopData,
  LocationLiveStoppedEventData,
  LiveDeviceState,
} from '@meeshy/shared/types/socketio-events';
import { type SocketUser } from '../utils/socket-helpers';
import {
  callerSocketStillAlive,
  liveLocationCallerOf,
  resolveLiveLocationParticipantId,
  type LiveLocationCaller,
} from './liveLocationCaller';
import {
  GLOBAL_ADULTS_ONLY_CODE,
  MINOR_GLOBAL_REFUSAL_MESSAGE,
} from '../../services/messaging/conversationWriteAdmission';
import { refusesMinorInConversationOfType } from '../../services/messaging/globalMinorGate';
import { GLOBAL_CONVERSATION_TYPE } from '@meeshy/shared/utils/global-minor-restriction';
import { validateSocketEvent } from '../../middleware/validation.js';
import {
  SocketLocationLiveStartSchema,
  SocketLocationLiveUpdateSchema,
  SocketLocationLiveStopSchema,
} from '../../validation/socket-event-schemas.js';
import { BLOCK_SET_REFRESH_MS, LiveLocationBlockCut, sessionKey } from './liveLocationBlockCut';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { getSocketRateLimiter, SOCKET_RATE_LIMITS } from '../../utils/socket-rate-limiter.js';
import { EngagementService } from '../../services/engagement/EngagementService';
import { guardedTimeout } from '../../utils/guarded-timer.js';
import { registerProcessLiveLocationCutter, unregisterProcessLiveLocationCutter } from '../../services/liveLocation/liveLocationCut';
import { liveWireSessionsOf, writeLiveLocationSessions } from '../liveLocationDeviceRegistry';
import {
  liveLocationInterServerOf,
  listenLiveLocationStopOrders,
  relayLiveLocationStop,
  type LiveLocationInterServer,
  type LiveLocationStopOrder,
  type LiveLocationStopTarget,
} from '../liveLocationStopRelay';
import { hasSocketIOClusterAdapter } from '../redis-adapter';
import { liveLocationAudienceFrom } from './liveLocationAudience';
import { LiveLocationReplay } from './liveLocationReplay';
import { admitLiveLocationIn, CONVERSATION_CLOSED_REFUSAL } from './liveLocationAdmission';
import { mergedLiveDeviceState, withDevice } from '../../validation/live-device-state';
import { LiveLocationVerbQueue } from './liveLocationVerbQueue';

const logger = enhancedLogger.child({ module: 'LocationHandler' });

export interface LocationHandlerDependencies {
  io: SocketIOServer;
  prisma: PrismaClient;
  connectedUsers: Map<string, SocketUser>;
  socketToUser: Map<string, string>;
  normalizeConversationId: (conversationId: string) => Promise<string>;
  /**
   * Le moteur d'engagement (#8959 `tool.location`, variante `live`). Absent ⇒
   * le moteur réel ; `null` ⇒ aucun crédit.
   */
  engagement?: Pick<EngagementService, 'recordActivity'> | null;
  /** Injectable pour les tests ; l'horloge murale en production. */
  now?: () => Date;
  /**
   * LE CANAL ENTRE NŒUDS par lequel un arrêt atteint le registre qui héberge le
   * partage (#23711). `undefined` ⇒ détecté sur `io`, et MUET tant qu'aucun
   * adaptateur de grappe n'est posé (`hasSocketIOClusterAdapter` ; la SURFACE
   * ne suffit pas à le dire, cf. `liveLocationStopRelay.ts`). `null` ⇒ aucun
   * canal, donc exactement le comportement d'avant ce lot.
   */
  interServer?: LiveLocationInterServer | null;
}

/** Un partage en cours, tel que le serveur le connaît. */
interface LiveLocationSession {
  readonly conversationId: string;
  readonly userId: string;
  readonly username: string;
  /** Le socket qui a démarré CE partage — le seul dont la mort le retire. */
  readonly socketId: string;
  readonly latitude: number;
  readonly longitude: number;
  readonly durationMinutes: number;
  readonly startedAt: Date;
  readonly expiresAt: Date;
  /** #23812 — le DERNIER état du téléphone publié ; absent si jamais publié. */
  readonly device?: LiveDeviceState;
  /**
   * #9927 — le partage vit dans Meeshy Global : chaque mise à jour revérifie
   * que le partageur n'est pas devenu mineur déclaré entre-temps (une lecture
   * de date de naissance, et seulement pour ces partages-là).
   */
  readonly inGlobal: boolean;
  /**
   * LE FILTRE D'ANNONCE (#16745) — l'ensemble bidirectionnel du blocage, tel
   * qu'il a été PROUVÉ au plus tard il y a `BLOCK_SET_REFRESH_MS`.
   *
   * Il ne gouverne que `started` et `updated`, les deux événements qui révèlent
   * une coordonnée, et seulement comme liste d'EXCLUSION. Les rétractations ne
   * le lisent pas (cf. `liveLocationBlockCut.ts` : une rétractation ne se
   * filtre pas).
   */
  readonly blockRelated: ReadonlySet<string>;
  /** L'instant de la dernière TENTATIVE de lecture — échouée comprise. */
  readonly blockRelatedAt: number;
}

export class LocationHandler {
  private io: SocketIOServer;
  private prisma: PrismaClient;
  private connectedUsers: Map<string, SocketUser>;
  private socketToUser: Map<string, string>;
  private normalizeConversationId: (conversationId: string) => Promise<string>;
  private rateLimiter = getSocketRateLimiter();
  /**
   * **PAR PROCESSUS, ET MIROITÉE SUR LA GRAPPE DEPUIS #23600.**
   *
   * Cette carte reste la SOURCE : elle porte le `blockRelated` du filtre
   * d'annonce, la minuterie du terme et la propriété par socket, et c'est elle
   * que les cinq fins de vie écrivent. Ce qui a changé est que chacune de ses
   * écritures republie, dans le sac de la socket qui héberge le partage, la
   * projection que `replayLiveLocationsTo` SERT — si bien qu'un pair servi par
   * un AUTRE nœud voit désormais les partages de celui-ci.
   *
   * **Elle ne s'écrit donc plus directement : `_setSession` / `_deleteSession`
   * sont les deux seules portes**, et `LiveLocationBlockCut` reçoit la première
   * en dépendance pour que sa coupure ne soit pas une sixième. Une écriture qui
   * sauterait la porte ne casserait rien d'AUJOURD'HUI — la coupure ne touche
   * que `blockRelated`, qui ne voyage pas — mais elle ferait DÉRIVER le sac le
   * jour où un champ servi la rejoint, et une dérive de miroir ne rougit pas.
   */
  private sessions = new Map<string, LiveLocationSession>();
  private expiryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly engagement: Pick<EngagementService, 'recordActivity'> | null;
  /**
   * L'horloge du handler — `deps.now` en test, l'horloge murale en production.
   *
   * **Tous** les chemins de ce handler la lisent, et c'est un invariant, pas un
   * goût : cinq sites appelaient `new Date()` en direct, dont les trois FINS DE
   * VIE d'un partage (déconnexion, clôture du fil, sortie d'un membre) et les
   * deux composeurs de `stoppedAt`. Un partage ouvert sous l'horloge injectée
   * était donc jugé terminé sous l'horloge RÉELLE : `_expireSessionNow` sort
   * sur `now >= session.expiresAt`, et c'est le témoin de l'EXPIRATION qui l'a
   * montré — il ne voyait aucune rétractation partir au salon.
   *
   * En production les deux horloges sont la même, donc rien ne se voyait ; le
   * coût était de rendre trois chemins de fin de vie INOBSERVABLES sous horloge
   * contrôlée, c'est-à-dire exactement ceux dont le défaut laisse une épingle
   * plantée jusqu'à huit heures.
   */
  private readonly now: () => Date;
  private readonly blockCut: LiveLocationBlockCut<LiveLocationSession>;
  private readonly replay: LiveLocationReplay<LiveLocationSession>;
  private readonly interServer: LiveLocationInterServer | null;
  private readonly stopOrdersOff: () => void;
  /** L'ordre d'application des trois verbes de cette socket (#23880) — doctrine : `liveLocationVerbQueue.ts`. */
  private readonly verbQueue = new LiveLocationVerbQueue();

  constructor(deps: LocationHandlerDependencies) {
    this.io = deps.io;
    this.prisma = deps.prisma;
    this.connectedUsers = deps.connectedUsers;
    this.socketToUser = deps.socketToUser;
    this.normalizeConversationId = deps.normalizeConversationId;
    this.engagement = deps.engagement === undefined ? new EngagementService(deps.prisma) : deps.engagement;
    this.now = deps.now ?? (() => new Date());
    this.blockCut = new LiveLocationBlockCut({ io: this.io, prisma: this.prisma, sessions: this.sessions, setSession: (key, session) => this._setSession(key, session), now: this.now, ttlMs: BLOCK_SET_REFRESH_MS });
    this.replay = new LiveLocationReplay({
      io: this.io,
      socketToUser: this.socketToUser,
      connectedUsers: this.connectedUsers,
      sessions: this.sessions,
      now: this.now,
      blockRelatedOf: context => this.blockCut.blockRelatedOf(context),
    });
    // La route de blocage coupe les partages de CE processus (#16794) : le registre se déclare lui-même.
    registerProcessLiveLocationCutter(this);
    // Et les trois fins de vie qui n'arrivent pas par la socket du partageur
    // traversent la grappe (#23711) : l'écoute n'applique que des effets LOCAUX.
    this.interServer = deps.interServer === undefined
      ? liveLocationInterServerOf(this.io, hasSocketIOClusterAdapter)
      : deps.interServer;
    this.stopOrdersOff = listenLiveLocationStopOrders(
      this.interServer,
      this._stopTarget(),
      error => logger.error('live location stop order failed', { error }),
    );
  }

  /** Enfilé AVANT tout `await` — la forme, et pourquoi, dans `liveLocationVerbQueue.ts`. */
  handleLiveLocationStart(socket: Socket, data: LocationLiveStartData, callback?: (response: SocketIOResponse<LocationLiveStartedEventData>) => void): Promise<void> {
    return this.verbQueue.inOrder(socket, () => this._startInOrder(socket, data, callback));
  }

  private async _startInOrder(socket: Socket, data: LocationLiveStartData, callback?: (response: SocketIOResponse<LocationLiveStartedEventData>) => void): Promise<void> {
    try {
      // Frontière socket : même garde Zod que les onze jumelles. Le schéma borne
      // coordonnées et durée (ce que faisait `_validateCoordinates` + la garde
      // de durée), et remonte le message métier sous `'Validation failed: …'`.
      const schemaValidation = validateSocketEvent(SocketLocationLiveStartSchema, data);
      if (schemaValidation.success === false) {
        this._sendError(callback, schemaValidation.error);
        return;
      }
      const validated = schemaValidation.data;

      const context = this._getUserContext(socket);
      if (!context) {
        this._sendError(callback, 'User not authenticated');
        return;
      }

      const allowed = await this.rateLimiter.checkLimit(context.userId, SOCKET_RATE_LIMITS.LOCATION_LIVE_START);
      if (!allowed) {
        this._sendError(callback, 'Rate limit exceeded');
        return;
      }

      const normalizedId = await this.normalizeConversationId(validated.conversationId);

      const participantId = await this._resolveParticipantId(context, normalizedId);
      if (!participantId) {
        this._sendError(callback, 'Not a participant in this conversation');
        return;
      }

      // Posée APRÈS l'appartenance, et c'est le seul ordre défendable : l'état
      // d'un fil ne se raconte pas à qui n'y est pas. Clôture et bout en bout
      // (#13365) : une lecture, deux refus (`liveLocationAdmission.ts`).
      const endingMark = this.blockCut.endingMark();
      const admission = await admitLiveLocationIn(this.prisma, normalizedId);
      if (admission.refusal) {
        callback?.({ success: false, ...admission.refusal });
        return;
      }

      // #9927 — une épingle en direct paraît à tout le salon : un mineur
      // déclaré ne la pose pas dans Meeshy Global (règle 5 de l'envoi).
      const now = this.now();
      const minorInGlobal = await refusesMinorInConversationOfType(this.prisma, {
        conversationType: admission.conversationType,
        userId: context.isAnonymous ? null : context.userId,
        now,
      });
      if (minorInGlobal) {
        callback?.({ success: false, error: MINOR_GLOBAL_REFUSAL_MESSAGE, code: GLOBAL_ADULTS_ONLY_CODE });
        return;
      }

      // LE BLOCAGE, FAIL-CLOSED (#16745) — une coordonnée vivante ne part pas
      // sans audience PROUVÉE. Le refus se présente comme les quatre autres de
      // ce verbe : l'appareil n'allume pas son GPS pour un partage que le
      // serveur n'a pas ouvert.
      const blockRelated = await this.blockCut.blockRelatedOf(context);
      if (blockRelated === null) {
        this._sendError(callback, 'Unable to resolve sharing audience');
        return;
      }
      // #13365 — le fil s'est éteint (clôture, bascule e2ee) pendant les lectures :
      // l'admission lue est périmée, et la relire dit pourquoi.
      if (this.blockCut.endedSince(normalizedId, endingMark)) {
        const late = await admitLiveLocationIn(this.prisma, normalizedId);
        callback?.({ success: false, ...(late.refusal ?? { error: CONVERSATION_CLOSED_REFUSAL }) });
        return;
      }

      // #23885 — voir {@link callerSocketStillAlive} : une session ouverte après
      // la mort de la socket n'appartient plus à personne. La garde est posée
      // AVANT l'ordre de préemption ci-dessous, et cet ordre fait partie d'elle.
      if (!callerSocketStillAlive(socket)) {
        logger.warn('live location start abandoned — socket died during admission', {
          conversationId: normalizedId,
          socketId: socket.id,
        });
        this._sendError(callback, 'Socket disconnected before the share could open');
        return;
      }

      const expiresAt = new Date(now.getTime() + validated.durationMinutes * 60_000);
      const device = mergedLiveDeviceState(undefined, validated.device, now.getTime());

      const eventData: LocationLiveStartedEventData = {
        conversationId: normalizedId,
        userId: context.userId,
        username: context.displayName,
        latitude: validated.latitude,
        longitude: validated.longitude,
        durationMinutes: validated.durationMinutes,
        expiresAt,
        startedAt: now,
        ...withDevice(device),
      };

      // #23721 — LA PRÉEMPTION TRAVERSE LA GRAPPE. `_openSession` ferme déjà
      // l'entrée précédente, et son commentaire dit pourquoi — « sinon l'ancien
      // terme retirerait le NOUVEAU partage » — mais il ne ferme QUE la carte de
      // ce nœud. L'ordre `stopped` ferme la même paire `(fil, compte)` partout,
      // minuterie comprise, et il le fait EN SILENCE : c'est exactement la forme
      // qu'un démarrage doit émettre, parce que le `started` diffusé juste en
      // dessous écrase déjà l'épingle chez les clients — un `stopped` diffusé
      // arriverait APRÈS lui et retirerait celle qu'on vient de poser.
      //
      // Au VERBE et non dans `_openSession` : un relais posé dans un EFFET est
      // ce que `liveLocationStopRelay.ts` interdit, et ce qui boucle.
      this._relayStopOrder({ kind: 'stopped', conversationId: normalizedId, userId: context.userId });

      this._openSession({
        conversationId: normalizedId,
        userId: context.userId,
        username: context.displayName,
        socketId: socket.id,
        latitude: validated.latitude,
        longitude: validated.longitude,
        durationMinutes: validated.durationMinutes,
        startedAt: now,
        expiresAt,
        ...withDevice(device),
        inGlobal: admission.conversationType === GLOBAL_CONVERSATION_TYPE,
        blockRelated,
        blockRelatedAt: now.getTime(),
      });

      callback?.({ success: true, data: eventData });
      // Diffuser aux AUTRES participants uniquement (socket.to, pas io.to) : le
      // partageur connaît déjà sa propre session via l'ACK ci-dessus, et les
      // clients traitent tout LOCATION_LIVE_* reçu comme l'état d'un pair DISTANT
      // (cf. StatusHandler typing + CallEventsHandler media-toggle). Un self-echo
      // ferait apparaître le partageur comme un partageur distant sur sa carte.
      //
      // UN VERBE, UN VERDICT (#16797) : l'ACK ci-dessus EST le verdict. La
      // diffusion peut lever (adaptateur, encodeur) ; si son échec tombait dans
      // le `catch` du verbe, l'appareil recevrait `success: false` APRÈS avoir
      // allumé son GPS sur `success: true`. La session ouverte est un fait
      // durable — `replayLiveLocationsTo` l'apprend à chaque pair qui ouvre le
      // fil — donc l'échec de l'annonce se journalise, il ne se rétracte pas.
      try {
        liveLocationAudienceFrom(socket, ROOMS.conversation(normalizedId), blockRelated)
          .emit(SERVER_EVENTS.LOCATION_LIVE_STARTED, eventData);
      } catch (broadcastError: unknown) {
        logger.error('location:live-started broadcast failed after ACK', {
          conversationId: normalizedId,
          error: broadcastError,
        });
      }
      this._creditLiveLocation(context, normalizedId);
    } catch (error: unknown) {
      logger.error('Error handling location:live-start', error);
      this._sendError(callback, error instanceof Error ? error.message : 'Failed to start live location');
    }
  }

  handleLiveLocationUpdate(socket: Socket, data: LocationLiveUpdateData): Promise<void> {
    return this.verbQueue.inOrder(socket, () => this._updateInOrder(socket, data));
  }

  private async _updateInOrder(socket: Socket, data: LocationLiveUpdateData): Promise<void> {
    try {
      // Frontière socket : même garde Zod que les jumelles. Un stream sans
      // callback — un refus se traduit par un `return` silencieux, comme le
      // faisait `_validateCoordinates`.
      const schemaValidation = validateSocketEvent(SocketLocationLiveUpdateSchema, data);
      if (schemaValidation.success === false) return;
      const validated = schemaValidation.data;

      const context = this._getUserContext(socket);
      if (!context) return;

      const allowed = await this.rateLimiter.checkLimit(context.userId, SOCKET_RATE_LIMITS.LOCATION_LIVE_UPDATE);
      if (!allowed) return;

      const normalizedId = await this.normalizeConversationId(validated.conversationId);

      const participantId = await this._resolveParticipantId(context, normalizedId);
      if (!participantId) return;

      const now = this.now();
      const key = sessionKey(normalizedId, context.userId);
      const session = this.sessions.get(key);
      // #9927 — une session CONNUE a passé la règle 5 à son départ. Une session
      // INCONNUE (redémarrage, ou client qui n'a jamais démarré) passe la même
      // vérification avant d'être relayée : sans elle, `live-update` seul
      // posait une épingle dans Global sans jamais rencontrer la garde. Son
      // verdict, avec celui du blocage, est retenu une minute (#16791).
      const unknownVerdict = session ? undefined : await this.blockCut.unknownSessionVerdict(key, normalizedId, context, now);
      if (unknownVerdict === 'refused' || unknownVerdict === null) return;
      // Passé le terme, la position n'est plus relayée. Sans cette borne le
      // retrait diffusé à l'expiration serait défait par la mise à jour
      // suivante : le pair recevrait un `stopped`, puis un `updated` qui
      // recrée l'épingle. Une session inconnue, elle, passe (cf. l'en-tête).
      if (session && now >= session.expiresAt) return;
      if (session?.inGlobal && await refusesMinorInConversationOfType(this.prisma, {
        conversationType: GLOBAL_CONVERSATION_TYPE,
        userId: context.isAnonymous ? null : context.userId,
        now,
      })) {
        this._expireSessionNow(key, session, now);
        return;
      }
      // LE BLOCAGE, RAFRAÎCHI PAR PAS D'UNE MINUTE (#16745). Trois états, et
      // ils se nomment : `undefined` = pas l'heure de relire ; `null` = relu
      // et RIEN PROUVÉ ; un ensemble = prouvé. Les deux premiers conduisent à
      // la même action — garder l'ensemble retenu — et c'est voulu : on
      // n'élargit JAMAIS l'audience d'une position sur un doute.
      let hidden: ReadonlySet<string>;
      if (session) {
        const dueForRefresh = now.getTime() - session.blockRelatedAt >= BLOCK_SET_REFRESH_MS;
        const refreshed = dueForRefresh ? await this.blockCut.refreshKnownSession(normalizedId, context) : undefined;
        // Relue APRÈS l'`await` : une coupure de blocage (`cutPair`, #16794)
        // tombée pendant la lecture ne doit pas être écrasée par l'ensemble d'avant.
        const current = this.sessions.get(key) ?? session;
        // #13365 — le fil n'admet plus de lieu en clair : la session s'éteint au
        // pas, et une extinction tombée pendant la lecture n'est pas défaite.
        if (refreshed === 'refused') {
          this._expireSessionNow(key, current, now);
          return;
        }
        if (now >= current.expiresAt) return;
        hidden = refreshed ?? current.blockRelated;

        // La dernière position connue est ce que le rattrapage rejouera : sans
        // ce rafraîchissement, un arrivant recevrait le point de DÉPART, qui
        // peut avoir des heures.
        this._setSession(key, {
          ...current,
          latitude: validated.latitude,
          longitude: validated.longitude,
          ...withDevice(mergedLiveDeviceState(current.device, validated.device, now.getTime())),
          blockRelated: hidden,
          blockRelatedAt: refreshed === undefined ? current.blockRelatedAt : now.getTime(),
        });
      } else {
        // Session INCONNUE (redémarrage, ou client qui n'a jamais démarré) :
        // elle passe la même porte que le départ, pas un chemin plus large —
        // `blockCut.unknownSessionVerdict` a déjà tu le point si rien n'était prouvé.
        if (unknownVerdict === undefined) return;
        hidden = unknownVerdict;
      }

      const eventData: LocationLiveUpdatedEventData = {
        conversationId: normalizedId,
        userId: context.userId,
        latitude: validated.latitude,
        longitude: validated.longitude,
        altitude: validated.altitude,
        accuracy: validated.accuracy,
        speed: validated.speed,
        heading: validated.heading,
        timestamp: now,
        ...withDevice(this.sessions.get(key)?.device ?? mergedLiveDeviceState(undefined, validated.device, now.getTime())),
      };

      // Aux autres participants uniquement — le partageur est la source des
      // updates, un self-echo n'aurait aucune valeur (cf. handleLiveLocationStart).
      liveLocationAudienceFrom(socket, ROOMS.conversation(normalizedId), hidden)
        .emit(SERVER_EVENTS.LOCATION_LIVE_UPDATED, eventData);
    } catch (error: unknown) {
      logger.error('Error handling location:live-update', error);
    }
  }

  handleLiveLocationStop(socket: Socket, data: LocationLiveStopData): Promise<void> {
    return this.verbQueue.inOrder(socket, () => this._stopInOrder(socket, data));
  }

  private async _stopInOrder(socket: Socket, data: LocationLiveStopData): Promise<void> {
    try {
      // Frontière socket : la PREMIÈRE garde de ce verbe (il n'en avait aucune).
      // Sans callback — refus = `return` silencieux.
      const schemaValidation = validateSocketEvent(SocketLocationLiveStopSchema, data);
      if (schemaValidation.success === false) return;
      const validated = schemaValidation.data;

      const context = this._getUserContext(socket);
      if (!context) return;

      const allowed = await this.rateLimiter.checkLimit(context.userId, SOCKET_RATE_LIMITS.LOCATION_LIVE_STOP);
      if (!allowed) return;

      const normalizedId = await this.normalizeConversationId(validated.conversationId);

      const participantId = await this._resolveParticipantId(context, normalizedId);
      if (!participantId) return;

      this._closeSession(sessionKey(normalizedId, context.userId));
      // L'ARRÊT ATTEINT LE NŒUD QUI HÉBERGE LE PARTAGE (#23711) : la carte de
      // CE nœud peut n'en rien savoir — un second appareil du même compte est
      // servi par n'importe quelle instance. La rétractation ci-dessous part à
      // la room, donc elle traverse déjà la grappe ; ce que l'ordre ferme est
      // l'entrée RÉSIDUELLE que le rattrapage rejouerait depuis #23600.
      this._relayStopOrder({ kind: 'stopped', conversationId: normalizedId, userId: context.userId });

      const eventData: LocationLiveStoppedEventData = {
        conversationId: normalizedId,
        userId: context.userId,
        stoppedAt: this.now(),
      };

      // Aux autres participants uniquement (cf. handleLiveLocationStart), et
      // SANS exclusion de blocage : une rétractation ne se filtre pas (#16745,
      // cf. `liveLocationBlockCut.ts`). Ce verbe n'exige d'ailleurs pas qu'un partage ait jamais
      // existé — ses quatre gardes sont Zod, le contexte, le débit et
      // l'appartenance — si bien qu'une exclusion tirée d'une session absente
      // n'aurait rien dit de vrai sur qui porte une épingle.
      socket.to(ROOMS.conversation(normalizedId)).emit(SERVER_EVENTS.LOCATION_LIVE_STOPPED, eventData);
    } catch (error: unknown) {
      logger.error('Error handling location:live-stop', error);
    }
  }

  /**
   * Retire les partages que CE socket portait. Jumeau exact du `typing:stop`
   * de `StatusHandler.handleSocketDisconnecting` — la position en direct était
   * le seul état éphémère par socket à ne pas l'avoir.
   *
   * Synchrone À DESSEIN : le point d'appel est `disconnecting`, la dernière
   * fenêtre où le socket est encore dans ses rooms. Rien ici n'a besoin de la
   * base — le registre porte déjà tout — et une seule `await` suffirait à
   * laisser la diffusion partir après la sortie des rooms.
   *
   * La propriété est portée par la session, pas par le compte : un second
   * appareil qui a repris le partage de la même conversation en est devenu
   * propriétaire, et la mort du premier ne le retire donc pas.
   */
  handleSocketDisconnecting(socketId: string): void {
    const now = this.now();
    for (const [key, session] of [...this.sessions]) {
      if (session.socketId !== socketId) continue;
      // Une entrée SURVIT à son terme — c'est elle qui fait taire les
      // `live-update` d'après, et c'est cette déconnexion qui la ramasse. Mais
      // son retrait a déjà été diffusé par la minuterie : le rediffuser ici
      // annoncerait deux fois la même fin.
      const wasLive = now < session.expiresAt;
      this._closeSession(key);
      if (wasLive) this._broadcastStopped(session);
    }
  }

  /**
   * Rejoue les partages en cours au socket qui entre dans la conversation —
   * **sur toute la GRAPPE depuis #23600**.
   *
   * Le corps vit dans `liveLocationReplay.ts` : c'est la seule unité de ce
   * handler qui LIT la grappe, et la seule dont la question ne vient d'aucun
   * verbe de socket. Elle reçoit le registre en LECTURE SEULE — aucune fin de
   * vie ne se décide là-bas.
   */
  replayLiveLocationsTo(socket: Socket, conversationId: string): Promise<void> {
    return this.replay.replayTo(socket, conversationId);
  }

  /**
   * Éteint les partages en cours d'une conversation qui vient d'être CLOSE.
   *
   * Appelée par `announceConversationClosed` — le point de convergence des
   * trois chemins de clôture — AVANT que `conversation:closed` ne parte : les
   * clients retirent le fil de leur cache sur cette annonce, et un
   * `location:live-stopped` qui arriverait après tomberait sur une
   * conversation qu'ils ne connaissent plus.
   *
   * Avancer le terme plutôt que supprimer l'entrée est ce qui fait tenir les
   * trois propriétés du cycle de vie sans en écrire une seule (cf. l'en-tête) :
   * les `live-update` d'après sont tus par la borne de
   * `handleLiveLocationUpdate`, `replayLiveLocationsTo` saute l'entrée, et
   * `handleSocketDisconnecting` la ramasse en voyant qu'elle n'est plus vive —
   * donc sans rediffuser une fin déjà annoncée.
   *
   * Un partage DÉJÀ terminé est sauté : son retrait a été diffusé par la
   * minuterie, et la clôture n'a pas à l'annoncer deux fois.
   */
  endSessionsForClosedConversation(conversationId: string): void {
    this._expireConversationLocally(conversationId);
    // **PIRE QUE L'ARRÊT EXPLICITE, à deux nœuds** (#23711) : la boucle
    // ci-dessus ne parcourt que la carte LOCALE, donc pour un partage hébergé
    // ailleurs il ne part AUCUNE rétractation — l'épingle reste sur une
    // position réelle, dans un fil que les clients viennent de retirer de leur
    // cache, jusqu'à huit heures. L'hôte diffuse donc, lui.
    this._relayStopOrder({ kind: 'expire-conversation', conversationId });
  }

  /** L'effet LOCAL de la clôture — ce qu'un ordre REÇU applique, sans relayer. */
  private _expireConversationLocally(conversationId: string): void {
    const now = this.now();
    for (const [key, session] of [...this.sessions]) {
      if (session.conversationId !== conversationId) continue;
      this._expireSessionNow(key, session, now);
    }
    // Une session INCONNUE n'a pas d'entrée à expirer : son verdict retenu se
    // retourne, et l'épingle que ses points avaient posée se retire (#13365).
    this.blockCut.refuseUnknownSessionsIn(conversationId).forEach(pinned => this._broadcastStopped(pinned));
  }

  /**
   * Éteint le partage qu'un membre tenait dans un fil dont il vient de SORTIR.
   *
   * La cinquième fin de vie, et la seule qui ne touche ni le partage ni le fil :
   * quitter, être banni, être retiré par un admin, supprimer le fil pour soi. Le
   * fil VIT, les autres membres restent dans la room — et le partage y survivait.
   *
   * Ce qu'elle coûtait est le symétrique exact de la clôture : le sortant perd
   * en sortant le seul pouvoir d'arrêter. `handleLiveLocationStop` commence par
   * `_resolveParticipantId`, qui exige `isActive: true` ; la sortie fait donc
   * taire le SEUL verbe capable de retirer l'épingle, et il tombe en silence —
   * un `return` sans callback ni erreur. L'épingle reste plantée dans un groupe
   * dont il ne fait plus partie, figée sur sa dernière position (les
   * `live-update` d'après sont refusés par la même garde), jusqu'à huit heures.
   *
   * `userId` est l'identifiant qui NOMME la room personnelle — `User.id` pour un
   * compte, `Participant.id` pour un invité de lien partagé. C'est exactement la
   * clé sous laquelle le registre range ses sessions (`SocketUser.id`, posé par
   * `AuthHandler` sous les deux formes) et exactement ce que les quatre routes
   * de sortie passent à `ROOMS.user()`. Les trois se lisent donc sans conversion.
   *
   * Appelée par `endConversationMembership` — le point de convergence des quatre
   * chemins — AVANT que les sockets du sortant ne quittent la room, parce que la
   * diffusion vise `ROOMS.conversation(...)`.
   *
   * **Cette note disait « et c'est le seul point d'accroche par lequel son
   * propre appareil apprend qu'il doit couper le GPS » : FAUX, mesuré sur les
   * deux clients (#23727).** Aucun ne s'arrête sur une rétractation ; elle
   * retire l'épingle CHEZ LES PAIRS, et c'est assez.
   */
  endSessionsForDepartedMember(conversationId: string, userId: string): void {
    this._expireMemberLocally(conversationId, userId);
    // Même mesure que la clôture, par le chemin inverse (#23711) : sans l'ordre,
    // le partage d'un membre hébergé par un autre nœud reste affiché au groupe
    // qui vient de l'exclure. (Son GPS continue dans les deux cas — #23727.)
    this._relayStopOrder({ kind: 'expire-member', conversationId, userId });
  }

  /** L'effet LOCAL de la sortie — ce qu'un ordre reçu applique, sans relayer. */
  private _expireMemberLocally(conversationId: string, userId: string): void {
    const key = sessionKey(conversationId, userId);
    const session = this.sessions.get(key);
    if (!session) return;
    this._expireSessionNow(key, session, this.now());
  }

  /**
   * CE QUE CE NŒUD OFFRE À UN ORDRE VENU D'AILLEURS — les trois effets locaux,
   * et rien qui relaie (#23711). Les trois sont des NO-OP chez un nœud qui
   * n'héberge pas la session visée, et c'est STRUCTUREL : il n'y a pas de garde
   * « suis-je l'hôte ? » à poser, et c'est heureux — un ordre est DIFFUSÉ.
   */
  private _stopTarget(): LiveLocationStopTarget {
    return {
      closeSilently: (conversationId, userId) => this._closeSession(sessionKey(conversationId, userId)),
      expireMember: (conversationId, userId) => this._expireMemberLocally(conversationId, userId),
      expireConversation: (conversationId) => this._expireConversationLocally(conversationId),
      cutPairLocally: (userA, userB) => this._cutPairLocally({ userA, userB }),
    };
  }

  /**
   * LA COUPURE, SUR CE NŒUD ET SANS RELAIS (#23722).
   *
   * `blockCut.cutPair` mute tout ce qui compte — les deux mémoires du pas et le
   * `blockRelated` de chaque session de la paire — AVANT son premier `await`,
   * puis attend les retraits d'épingle. Détacher sa promesse laisse donc courir
   * les mutations sous le verrou `applyingOrder` et sort la DIFFUSION de sa
   * portée, ce que le contrat de `cutPairLocally` exige : le verrou garde « un
   * ordre n'engendre pas un ordre », et une queue qui ne relaie rien n'a pas à
   * être gardée — l'y garder supprimerait un relais légitime parti pendant ce
   * temps.
   *
   * Le `.catch` n'est pas facultatif : une promesse DÉTACHÉE sans lui termine le
   * processus sous Node 22 (leçon 230, cliquet `detached-promise-catch-sweep`).
   */
  private _cutPairLocally(pair: { readonly userA: string; readonly userB: string }): void {
    void this.blockCut.cutPair(pair).catch((error: unknown) =>
      logger.error('live location block cut failed on order', { error }));
  }

  /** L'ordre part aux AUTRES nœuds, sans attendre personne : le recours d'un ordre perdu est le terme. */
  private _relayStopOrder(order: LiveLocationStopOrder): void {
    relayLiveLocationStop(this.interServer, order, error =>
      logger.debug('live location stop order not relayed', { error }));
  }

  /**
   * UN BLOCAGE ENTRE DEUX COMPTES COUPE LEURS PARTAGES EN COURS (#16794), SUR
   * TOUS LES NŒUDS (#23722).
   *
   * L'ordre part AVANT l'effet local, et c'est le seul endroit de cette famille
   * où l'ordre compte : la fenêtre que ce lot ferme est une fenêtre de
   * CONFIDENTIALITÉ — jusqu'à 120 positions GPS successives vers un compte qui
   * vient de bloquer le partageur — donc chaque milliseconde d'attente est
   * servie en points. L'effet local n'a aucune dépendance sur le relais, et
   * réciproquement.
   *
   * `relayLiveLocationStop` ne lève pas et n'attend personne ; un nœud
   * injoignable à cet instant retombe sur le pas d'une minute, c'est-à-dire sur
   * le comportement d'avant ce lot.
   */
  cutPair(pair: { readonly userA: string; readonly userB: string }): Promise<void> {
    this._relayStopOrder({ kind: 'block-cut', userA: pair.userA, userB: pair.userB });
    return this.blockCut.cutPair(pair);
  }

  /**
   * Avance le terme à MAINTENANT et diffuse le retrait — l'extinction, en un
   * seul geste et pour les deux fins qui l'exigent.
   *
   * Avancer le terme plutôt que supprimer l'entrée est ce qui fait tenir les
   * trois propriétés du cycle de vie sans en écrire une seule : les
   * `live-update` d'après sont tus par la borne de `handleLiveLocationUpdate`,
   * `replayLiveLocationsTo` saute l'entrée, et `handleSocketDisconnecting` la
   * ramasse en voyant qu'elle n'est plus vive — donc sans rediffuser une fin
   * déjà annoncée.
   *
   * Un partage DÉJÀ terminé est sauté : son retrait a été diffusé par la
   * minuterie, et rien n'a à l'annoncer deux fois.
   */
  private _expireSessionNow(key: string, session: LiveLocationSession, now: Date): void {
    if (now >= session.expiresAt) return;

    const timer = this.expiryTimers.get(key);
    if (timer) {
      clearTimeout(timer);
      this.expiryTimers.delete(key);
    }
    this._setSession(key, { ...session, expiresAt: now });
    this._broadcastStopped(session);
  }

  /** Désarme les minuteries — arrêt de la passerelle, et isolation des tests. */
  dispose(): void {
    for (const timer of this.expiryTimers.values()) clearTimeout(timer);
    this.expiryTimers.clear();
    // Les sacs se vident par la porte, pas par un `clear` qui les laisserait
    // peuplés : `dispose` sert aussi à ISOLER un témoin, où les sockets
    // survivent au handler.
    for (const key of [...this.sessions.keys()]) this._deleteSession(key);
    unregisterProcessLiveLocationCutter(this);
    // L'écoute se retire aussi : un handler jeté qui appliquerait encore des
    // ordres écrirait dans le registre du témoin suivant.
    this.stopOrdersOff();
  }

  private _openSession(session: LiveLocationSession): void {
    const key = sessionKey(session.conversationId, session.userId);
    // Un redémarrage remplace la session précédente : sa minuterie doit mourir
    // avec elle, sinon l'ancien terme retirerait le NOUVEAU partage.
    this._closeSession(key);
    this._setSession(key, session);

    const timer = guardedTimeout({ name: 'live-location-expiry', afterMs: Math.max(0, session.expiresAt.getTime() - session.startedAt.getTime()), logger, run: () => {
      this.expiryTimers.delete(key);
      // L'entrée SURVIT à son terme, elle n'est pas supprimée ici : c'est elle
      // qui fait taire les `live-update` d'après (cf. handleLiveLocationUpdate).
      // La déconnexion du partageur est ce qui la ramasse.
      this._broadcastStopped(session);
      // #23855 — ce chemin n'écrivait RIEN : l'extinction par terme ne passe par
      // aucun `_setSession`, donc le sac gardait la position jusqu'à la
      // déconnexion. Les deux extinctions republient la projection filtrée.
      this._publishSessionsOf(session.socketId);
    } });
    if (typeof (timer as { unref?: () => void }).unref === 'function') {
      (timer as { unref: () => void }).unref();
    }
    this.expiryTimers.set(key, timer);
  }

  private _closeSession(key: string): void {
    const timer = this.expiryTimers.get(key);
    if (timer) {
      clearTimeout(timer);
      this.expiryTimers.delete(key);
    }
    this._deleteSession(key);
  }

  /**
   * LA PORTE D'ÉCRITURE du registre (#23600) : la carte, puis le miroir de la
   * socket qui héberge le partage.
   *
   * Le miroir se RECALCULE depuis la carte au lieu de se corriger d'un delta —
   * la carte fait foi, et une republication complète ne peut pas dériver d'elle.
   */
  private _setSession(key: string, session: LiveLocationSession): void {
    this.sessions.set(key, session);
    this._publishSessionsOf(session.socketId);
  }

  /**
   * Le retrait, miroir compris. Le `socketId` se lit sur l'entrée AVANT de la
   * retirer : sans lui, la republication ne saurait pas quel sac vider — et une
   * reprise par un SECOND appareil retire la session d'un socket qui n'est pas
   * celui qui a demandé l'arrêt.
   */
  private _deleteSession(key: string): void {
    const session = this.sessions.get(key);
    this.sessions.delete(key);
    if (session) this._publishSessionsOf(session.socketId);
  }

  /**
   * Republie, dans le sac de CETTE socket, les partages que le registre lui
   * attribue — sa projection servie par le rattrapage, et rien de plus.
   *
   * La socket est cherchée dans le namespace LOCAL, et c'est correct par
   * construction : une session n'est créée que par le nœud qui porte la socket
   * du partageur. Une socket déjà disparue (déconnexion, redémarrage) n'a plus
   * de sac à tenir, et son absence du registre de l'adaptateur dit déjà qu'elle
   * ne partage plus — la propriété est STRUCTURELLE, pas réglée.
   */
  private _publishSessionsOf(socketId: string): void {
    const socket = this.io.sockets.sockets.get(socketId);
    if (!socket) return;
    // #23855 — la projection NE PORTE QUE LES VIVANTS ; voir
    // {@link liveWireSessionsOf}, qui dit ce qu'une coordonnée éteinte coûtait.
    writeLiveLocationSessions(socket, liveWireSessionsOf(this.sessions.values(), socketId, this.now()));
  }

  /**
   * Diffusion À TOUTE la room, partageur inclus — la seule des quatre à ne pas
   * passer par `socket.to`. Elle porte une décision du SERVEUR (le terme est
   * atteint, ou le socket est mort), pas le geste d'un pair : le partageur doit
   * l'apprendre pour cesser d'émettre. Les clients rangent les
   * `LOCATION_LIVE_*` par `userId` de pair distant, où sa propre entrée n'existe
   * pas — un self-echo de `stopped` y est donc sans effet, et il est le seul
   * point d'accroche possible pour un client qui voudra arrêter sa minuterie.
   */
  private _broadcastStopped(session: Pick<LiveLocationSession, 'conversationId' | 'userId'>): void {
    const eventData: LocationLiveStoppedEventData = {
      conversationId: session.conversationId,
      userId: session.userId,
      stoppedAt: this.now(),
    };
    // AUCUNE exclusion : une rétractation ne se filtre pas (#16745, cf.
    // `liveLocationBlockCut.ts`). C'est aussi ce qui rend cette unité tenable là où elle est
    // appelée — `handleSocketDisconnecting` est synchrone À DESSEIN (dernière
    // fenêtre où le socket est dans ses rooms), et une seule `await` suffirait
    // à laisser la diffusion partir après la sortie des rooms.
    this.io.to(ROOMS.conversation(session.conversationId)).emit(
      SERVER_EVENTS.LOCATION_LIVE_STOPPED,
      eventData
    );
  }

  /**
   * `tool.location`, variante `live` (#8959) — un partage en direct DÉMARRÉ.
   * Le lieu fixe, lui, voyage dans un message et se crédite à son envoi. Un
   * anonyme n'a pas de compteur. Hors du chemin de l'ACK.
   */
  private _creditLiveLocation(context: { userId: string; isAnonymous: boolean }, conversationId: string): void {
    const engagement = this.engagement;
    if (!engagement || context.isAnonymous) return;
    void Promise.resolve()
      .then(() => engagement.recordActivity(context.userId, 'tool.location', { conversationId, variant: 'live' }))
      .catch((error: unknown) => logger.warn('tool.location live engagement credit failed', { conversationId, error }));
  }

  private _getUserContext(socket: Socket): LiveLocationCaller | null {
    return liveLocationCallerOf(socket, this.socketToUser, this.connectedUsers);
  }

  private _resolveParticipantId(
    context: Pick<LiveLocationCaller, 'userId' | 'isAnonymous' | 'participantId'>,
    conversationId: string
  ): Promise<string | undefined> {
    return resolveLiveLocationParticipantId(this.prisma, context, conversationId);
  }

  private _sendError<T>(callback: ((response: SocketIOResponse<T>) => void) | undefined, message: string): void {
    callback?.({ success: false, error: message });
  }
}
