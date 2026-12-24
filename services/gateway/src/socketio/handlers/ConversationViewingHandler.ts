/**
 * « Est dans la conversation » (#8892).
 *
 * Un utilisateur est ICI tant qu'au moins un de ses sockets a l'écran de la
 * conversation ouvert et au premier plan. L'appartenance à la room ne le dit
 * pas : `AuthHandler._joinUserConversations` fait entrer chaque socket dans
 * TOUTES ses rooms à l'authentification.
 *
 * Signal d'ACTIVITÉ, sur le modèle de `typing:start` : il voyage dans la room
 * de la conversation, n'expose ni `isOnline` ni `lastActiveAt`, et exclut les
 * pairs bloqués dans les deux sens. Un utilisateur qui retient la trace
 * `conversationPresence` (mode fantôme, #25343) ou son statut en ligne n'est
 * annoncé qu'à ses Sangs (#25217, `conversationViewingBlood.ts`) — il voit les
 * autres, les autres ne le voient pas.
 *
 * Tout vit en mémoire : aucune écriture en base, un registre borné par le
 * nombre de sockets connectés, vidé à `disconnecting`.
 *
 * ─── CE QUE CE FILTRE COUVRE, DEPUIS #21081 ─────────────────────────────────
 *
 * **La grappe entière.** Il était LOCAL AU NŒUD, et #16800 l'écrivait ici
 * depuis sa pose : l'exclusion se composait depuis `userSockets`, une `Map` par
 * processus, alors que la diffusion traverse les instances (l'adaptateur Redis
 * est monté en production). Avec une seconde instance, un pair bloqué attaché à
 * l'autre nœud aurait reçu les annonces émises ici.
 *
 * Elle se compose désormais de ROOMS PERSONNELLES (`ROOMS.user(clé)`), que le
 * redis-adapter publie avec la diffusion et que chaque nœud résout CHEZ LUI.
 * **Et ce handler ne reçoit plus `userSockets` du tout** : la carte n'avait
 * d'autre usage que cette exclusion, donc la retirer rend la régression
 * structurellement impossible plutôt que simplement interdite — ce qu'aucun
 * cliquet ne peut offrir.
 */

import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { CLIENT_EVENTS, SERVER_EVENTS, ROOMS } from '@meeshy/shared/types/socketio-events';
import type { ViewingEvent } from '@meeshy/shared/types/socketio-events';
import type { MeeshySocket as Socket } from '../typed-socket';
import type { ServerEmitTarget } from '../serverEmit';
import { getConnectedUser, knownConversationId, type SocketUser } from '../utils/socket-helpers';
import { resolveParticipant } from '../utils/participant-resolver';
import { validateSocketEvent } from '../../middleware/validation.js';
import { SocketViewingActivitySchema, SocketViewingSchema } from '../../validation/socket-event-schemas.js';
import { getSocketRateLimiter, SOCKET_RATE_LIMITS } from '../../utils/socket-rate-limiter.js';
import { SerialQueue } from '../utils/serial-queue';
import { enhancedLogger } from '../../utils/logger-enhanced.js';
import { setConversationViewingProbe } from '../conversationViewingProbe';
import {
  clusterViewersOf,
  noteViewing,
  noteViewingStopped,
  viewingPeerDevices,
  type ViewingCarrier,
  type ViewingDeviceIO,
  type ViewingPeerDevices,
} from '../viewingDeviceRegistry';
import { expireConversationRooms } from '../conversationRooms';
import { MAX_PENDING_OPENINGS, MAX_VIEWED_CONVERSATIONS, withPendingOpening, withoutPendingOpening } from './conversationViewingLimits';
import { BloodViewings } from './conversationViewingBlood';
import {
  blockRelatedOf,
  bloodAudience,
  normalizedConversationId,
  sharesConversationPresence,
  type ConversationPresencePrivacy,
} from './conversationViewingAudience';

const logger = enhancedLogger.child({ module: 'ConversationViewingHandler' });

/**
 * La porte d'`io` de ce handler : la DIFFUSION et la LECTURE DE GRAPPE (#23599).
 *
 * Les deux membres sont déclarés ensemble plutôt que par une intersection de
 * deux ports : ils ne partagent aucune méthode, donc l'intersection n'apporte
 * rien et ferait de ce type une composition à relire. `ViewingIO` est un
 * SUR-ENSEMBLE de `ViewingDeviceIO` — ce que `tsc` prouve au site d'appel.
 */
export interface ViewingIO extends ViewingDeviceIO {
  to(room: string | string[]): { except(socketIds: string[]): ServerEmitTarget };
}

export interface ConversationViewingHandlerDependencies {
  io: ViewingIO;
  prisma: PrismaClient;
  privacyPreferencesService: ConversationPresencePrivacy;
  connectedUsers: Map<string, SocketUser>;
  socketToUser: Map<string, string>;
  /** Injectable pour les tests ; l'horloge murale en production (#16752). */
  now?: () => number;
  /** Ce compte vient d'ouvrir vraiment la conversation, depuis cette socket : son épiage s'éteint (#26256). */
  onOpened?: (opening: { readonly socketId: string; readonly userId: string; readonly conversationId: string }) => void;
  /** Une socket vient de refermer ces conversations : les aperçus qu'elle faisait taire se rejugent (#26256). */
  onClosed?: (conversationIds: readonly string[]) => void;
}

/**
 * Le pas de rafraîchissement du filtre d'annonce (#16752).
 *
 * `viewing:activity` revient toutes les deux secondes pendant que l'écran reste
 * ouvert (#9061, 90/min autorisés), et son filtre était écrit UNE fois par
 * `viewing:start` puis jamais relu : quelqu'un qui bloquait un lecteur
 * continuait de voir son point PULSER, sans aucune borne de temps — aussi
 * longtemps que l'écran restait ouvert.
 *
 * Même pas que le jumeau de la position (`LocationHandler`), et pour la même
 * raison : relire à chaque pouls mettrait la base sur le trajet d'un signal qui
 * bat toutes les deux secondes. Le jumeau de la FRAPPE, lui, relit à chaque
 * `typing:start` — il peut, parce qu'une frappe est bornée par la vitesse des
 * doigts et par son propre étranglement de 3 s.
 */
const BLOCK_SET_REFRESH_MS = 60_000;

/**
 * `blockRelated` est le FILTRE D'ANNONCE de ce socket (#16752) : il gouverne
 * `viewing:start`, l'instantané et `viewing:activity` — les trois émissions qui
 * NOMMENT un lecteur — et rien d'autre. Les deux rétractations ne le lisent pas
 * (une rétractation ne se filtre pas, cf. `retract`).
 *
 * Il est lu à l'ouverture et retenu, parce que `viewing:activity` arrive toutes
 * les deux secondes (#9061) et ne doit pas relire la base à chaque pouls ; il se
 * rafraîchit par pas de `BLOCK_SET_REFRESH_MS`, sans quoi un blocage POSTÉRIEUR
 * à l'ouverture restait sans effet tant que l'écran demeurait ouvert.
 */
type SocketViewing = {
  readonly userId: string;
  /**
   * La socket elle-même, pour écrire son registre de grappe (#23599).
   *
   * `untrack` ne reçoit qu'un `socketId` — ses deux appelants n'ont rien
   * d'autre — et il doit pourtant vider le sac de la socket, sans quoi un pair
   * la lirait encore en train de regarder ce qu'elle vient de fermer. La
   * référence vit donc avec l'entrée, et elle a exactement sa durée de vie :
   * l'entrée est retirée au départ de la socket, par ce même `untrack`.
   */
  readonly carrier: ViewingCarrier;
  readonly conversationIds: ReadonlySet<string>;
  readonly blockRelated: ReadonlySet<string>;
  /** L'instant de la dernière TENTATIVE de lecture — échouée comprise. */
  readonly blockRelatedAt: number;
};

export { MAX_PENDING_OPENINGS, MAX_VIEWED_CONVERSATIONS };

export class ConversationViewingHandler {
  private readonly io: ViewingIO;
  private readonly prisma: PrismaClient;
  private readonly privacyPreferencesService: ConversationViewingHandlerDependencies['privacyPreferencesService'];
  private readonly connectedUsers: Map<string, SocketUser>;
  private readonly socketToUser: Map<string, string>;
  private readonly now: () => number;
  private readonly onOpened: NonNullable<ConversationViewingHandlerDependencies['onOpened']>;
  private readonly onClosed: NonNullable<ConversationViewingHandlerDependencies['onClosed']>;
  /**
   * **LE REGISTRE DES REGARDS EST PAR PROCESSUS — et le FILTRE ne l'est pas**
   * (#21127, constat C8 de l'audit de #21081).
   *
   * Depuis #21081, les exclusions de confidentialité de ce handler portent des
   * ROOMS PERSONNELLES que chaque nœud résout chez lui : **le filtre couvre la
   * grappe entière.** Cette phrase est juste du FILTRE, et elle se relit trop
   * facilement comme « ce handler est correct en grappe ». Ces deux cartes,
   * elles, restent des `Map` d'INSTANCE.
   *
   * **PARTAGÉ DEPUIS #23599, et ces deux cartes restent.** Le registre vit
   * désormais AUSSI dans `socket.data` (`viewingDeviceRegistry`), que
   * l'adaptateur publie : `viewersOf` et `isHere` interrogent la grappe, et
   * ces cartes sont la moitié qu'une indisponibilité de Redis ne retire pas.
   * Elles décident d'ABORD, et un `unproven` rend exactement le verdict
   * d'avant ce lot — la dégradation est MONOTONE. Un SEUL site écrit les deux
   * exemplaires (`track` / `untrack`), donc leur divergence est
   * structurellement impossible.
   *
   * Ce que le défaut coûtait, et qui est fermé : l'instantané
   * `viewing:snapshot` (`alreadyHere`) omettait les lecteurs hébergés
   * ailleurs, et la sonde `setConversationViewingProbe` répondait « pas ici »
   * pour eux. **Ses importateurs sont CINQ services, pas trois** — la batterie
   * des Proches (#14147, `batteryDeps`), l'appel (`phoneCallDeps`), la
   * joignabilité (`phoneReachabilityDeps`), l'heure locale (`localTimeDeps`)
   * et le sommeil (`sleepDeps`) — et tous convergent vers un unique
   * consommateur, `batteryContextReaderOf`. Le compte de #21127 disait trois,
   * « mesuré » : il comptait des sites d'import, et il en comptait trop peu
   * (leçon 261).
   *
   * **Ce n'était PAS une fuite** — on omettait des lecteurs, on n'en révélait
   * aucun — et à UN nœud ces cartes ÉTAIENT la vérité, ce que le dépôt déploie
   * aujourd'hui (`container_name` fixe, aucun `replicas` : N = 1). Le défaut
   * était donc LATENT, et il s'ouvrait le jour où #9232 monte la seconde
   * passerelle.
   *
   * Reste local par décision mesurée : l'énumération des conversations
   * CANDIDATES d'`emitRoomSnapshots` (**#23692**, raison écrite sur place).
   *
   * > « Un invariant annoncé plus fort qu'il n'est vaut moins que pas
   * > d'invariant » (#16800). Ce commentaire a existé pour que la phrase de
   * > #21081 ne couvre pas, par contagion, ce qu'elle ne disait pas — et c'est
   * > par lui que ce lot a trouvé son travail.
   */
  private readonly bySocket = new Map<string, SocketViewing>();
  private readonly byConversation = new Map<string, Map<string, Set<string>>>();
  /**
   * Les ouvertures reçues AVANT la fin de l'authentification du socket (#9047).
   * iOS émet `viewing:start` dès la connexion — au démarrage, au retour au
   * premier plan, à chaque reconnexion — pendant que la passerelle attend
   * encore cinq lectures avant d'inscrire le socket : l'ouverture tombait en
   * silence et le pair ne voyait jamais le point « ici ». Elle attend ici, et
   * `afterAuthentication` la rejoue.
   */
  private readonly pendingBySocket = new Map<string, ReadonlySet<string>>();
  /**
   * Les gestes d'UN socket s'appliquent dans l'ordre où il les a envoyés
   * (#9052). `viewing:start` attend plusieurs lectures ; un `viewing:stop`
   * (image ouverte) ou une déconnexion arrivés pendant ce temps le
   * précédaient, puis le `start` réinscrivait un lecteur parti — voire un
   * socket mort, à jamais « ici ».
   */
  private readonly queueBySocket = new SerialQueue();
  private readonly rateLimiter = getSocketRateLimiter();
  private readonly blood: BloodViewings;

  constructor(deps: ConversationViewingHandlerDependencies) {
    this.io = deps.io;
    this.prisma = deps.prisma;
    this.privacyPreferencesService = deps.privacyPreferencesService;
    this.connectedUsers = deps.connectedUsers;
    this.socketToUser = deps.socketToUser;
    this.now = deps.now ?? (() => Date.now());
    this.onOpened = deps.onOpened ?? (() => undefined);
    this.onClosed = deps.onClosed ?? (() => undefined);
    // #14147 — la batterie des Proches demande « a-t-il la conversation ouverte ? ».
    setConversationViewingProbe((userId, conversationIds) => this.isViewingAny(userId, conversationIds));
    this.blood = new BloodViewings({
      io: this.io, now: this.now, refreshMs: BLOCK_SET_REFRESH_MS,
      events: { start: SERVER_EVENTS.VIEWING_START, stop: SERVER_EVENTS.VIEWING_STOP, activity: SERVER_EVENTS.VIEWING_ACTIVITY },
      ...bloodAudience(this.prisma, (conversationId, error) => logger.warn('viewing blood read failed', { conversationId, cause: String(error) })),
      onEmitError: (error, event, conversationId) => logger.error('viewing broadcast failed', { error, event, conversationId }),
    });
  }

  /**
   * Les gestes du client : ouvrir, quitter, être actif (#9061), et passer en
   * arrière-plan — une app qui n'est plus au premier plan n'est plus dans
   * aucune conversation. `CallEventsHandler` écoute le même `presence:app-state`
   * pour la sonnerie.
   */
  listen(socket: Socket): void {
    const logged = (event: string) => (error: unknown) =>
      logger.error('viewing listener failed', { error, event, socketId: socket.id });
    socket.on(CLIENT_EVENTS.VIEWING_START, data => {
      this.handleStart(socket, data).catch(logged(CLIENT_EVENTS.VIEWING_START));
    });
    socket.on(CLIENT_EVENTS.VIEWING_STOP, data => {
      this.handleStop(socket, data).catch(logged(CLIENT_EVENTS.VIEWING_STOP));
    });
    socket.on(CLIENT_EVENTS.VIEWING_ACTIVITY, data => {
      this.handleActivity(socket, data).catch(logged(CLIENT_EVENTS.VIEWING_ACTIVITY));
    });
    socket.on(CLIENT_EVENTS.PRESENCE_APP_STATE, data => {
      this.handleAppState(socket, data).catch(logged(CLIENT_EVENTS.PRESENCE_APP_STATE));
    });
  }

  handleStart(socket: Socket, data: unknown): Promise<void> {
    return this.inOrder(socket.id, () => this.start(socket, data));
  }

  handleStop(socket: Socket, data: unknown): Promise<void> {
    return this.inOrder(socket.id, () => this.stop(socket, data));
  }

  /**
   * Le lecteur ICI regarde, écoute ou agit (#9061) : relayé à la room pour que
   * son point pulse. Rien pour un socket qui n'a pas annoncé la conversation —
   * l'activité ne révèle jamais plus que `viewing:start`.
   */
  handleActivity(socket: Socket, data: unknown): Promise<void> {
    return this.inOrder(socket.id, () => this.activity(socket, data));
  }

  handleAppState(socket: Socket, data: { foreground?: boolean } | undefined): Promise<void> {
    return this.inOrder(socket.id, () => this.appState(socket, data));
  }

  /**
   * Le socket vient d'être inscrit : on annonce les ouvertures qu'il avait
   * envoyées trop tôt, puis on lui redit qui est déjà là.
   */
  afterAuthentication(socket: Socket): Promise<void> {
    return this.inOrder(socket.id, async () => {
      const pending = this.pendingBySocket.get(socket.id) ?? new Set<string>();
      this.pendingBySocket.delete(socket.id);
      for (const conversationId of pending) {
        await this.start(socket, { conversationId });
      }
      await this.emitRoomSnapshots(socket);
    });
  }

  /**
   * LE PARTANT N'EST PLUS ICI (#16654) — le PREMIER verbe du registre qui ne
   * soit pas claveté par socket, et c'est ce qui le rendait nécessaire : toute
   * la surface publique ci-dessus part d'un `socket.id`, si bien qu'aucune
   * route ne pouvait rétracter un spectateur. Mesuré avant ce lot : deux
   * fichiers seulement citaient le registre, le gestionnaire et le manager.
   *
   * La garde de `viewing:activity` ferme le RELAIS vivant ; celle-ci ferme
   * l'ÉTAT SERVEUR, et les deux sont nécessaires. Le relais suppose que
   * l'appareil du partant parle encore ; l'instantané, non — `viewersOf` ne
   * filtre que soi et le blocage, donc un pair qui ouvre le fil APRÈS le
   * retrait s'entendait nommer un non-membre, sans aucune coopération de
   * personne.
   *
   * Unique appelant : `endConversationMembership`, le point de convergence des
   * chemins de fin d'appartenance — c'est là qu'est écrit POURQUOI l'extinction
   * précède l'éviction des rooms.
   *
   * **Ne rejette jamais** (contrat de `DepartedMemberEphemeralState`) : les
   * appelants ont déjà commis leur écriture quand cette unité s'exécute.
   *
   * Pas de `inOrder` : les mutations du registre sont SYNCHRONES, donc
   * atomiques vis-à-vis de la boucle d'événements, et le seul `await` vient
   * après elles. Un `viewing:start` concurrent du même socket ne peut pas
   * réinscrire le partant — il regate sur `resolveParticipant`, dont le cache
   * vient d'être invalidé par le même appelant.
   */
  async retractViewingForDepartedMember(conversationId: string, userId: string): Promise<void> {
    try {
      this.blood.closeDeparted(conversationId, userId);
      this.blood.forgetReader(conversationId, userId);
      const socketIds = [...(this.byConversation.get(conversationId)?.get(userId) ?? [])];
      if (socketIds.length === 0) return;

      socketIds.forEach(socketId => this.untrack(socketId, [conversationId]));

      // CETTE RÉTRACTATION NE CONSULTE PAS LES APPAREILS PAIRS, et c'est la
      // seule des deux qui ne le fasse pas (#23599, constat d'audit).
      //
      // La question d'une FERMETURE D'ÉCRAN est « ce COMPTE regarde-t-il
      // encore ? », et un autre appareil qui regarde la rend « oui » : la
      // présence est un signal par UTILISATEUR. La question d'une FIN
      // D'APPARTENANCE n'est pas celle-là. Ce compte n'a plus le DROIT d'être
      // ici, donc ce qu'un de ses appareils tient encore ouvert n'est pas une
      // raison de garder son point allumé — c'est la raison de l'éteindre.
      //
      // Le piège est que `isHere` avait l'air juste ici : avant #23599 la même
      // ligne existait, et elle était VACUEMENT FAUSSE — `socketIds` est
      // l'ensemble EXACT des sockets locales de ce compte qui regardaient ce
      // fil, les trois lignes du dessus venaient de les retirer toutes, donc
      // la carte d'instance ne pouvait que répondre « non » et la diffusion
      // partait TOUJOURS. Rendre cette lecture vivante à l'échelle de la
      // grappe lui a fait dire, pour la première fois, « oui » — et rendu
      // l'extinction COOPÉRATIVE, c'est-à-dire exactement ce que #16654 est
      // venu supprimer (« sans aucune coopération de personne »).
      //
      // > **Rendre vivante une garde morte n'est pas un no-op : c'est poser
      // > une décision que personne n'a prise.** Avant d'étendre la portée
      // > d'une lecture, demander ce que son site d'appel ferait de la réponse
      // > qu'elle ne pouvait pas rendre.
      //
      // Et un nœud ne peut pas vider le sac d'une socket qu'il n'héberge pas :
      // le registre distant de ce compte reste périmé jusqu'à son éviction de
      // la room, qu'`endConversationMembership` fait juste après. La
      // diffusion, elle, ne dépend plus de lui.

      // Sans exclusion, comme toute rétractation (#16752, cf. `retract`). Elle
      // ne lit donc plus la base — deux requêtes de moins sur un chemin dont le
      // contrat est de NE JAMAIS REJETER, et une posture de moins à tenir
      // juste.
      this.broadcast(SERVER_EVENTS.VIEWING_STOP, { userId, conversationId }, new Set());
    } catch (error) {
      logger.error('viewing retraction for departed member failed', { error, conversationId, userId });
    }
  }

  handleSocketDisconnecting(socketId: string): Promise<void> {
    return this.inOrder(socketId, async () => {
      this.pendingBySocket.delete(socketId);
      await this.retractAll(socketId);
    });
  }

  /**
   * Le mécanisme vit dans `utils/serial-queue.ts` depuis #23880 — il y était
   * écrit QUATRE fois. La politique d'erreur reste ici : l'échec remonte à
   * l'émetteur du verbe, et la file avance quand même.
   */
  private inOrder(socketId: string, task: () => Promise<void>): Promise<void> {
    return this.queueBySocket.inOrder(socketId, task);
  }

  private async start(socket: Socket, data: unknown): Promise<void> {
    const validation = validateSocketEvent(SocketViewingSchema, data);
    if (!validation.success) return;

    const userIdOrToken = this.socketToUser.get(socket.id);
    if (!userIdOrToken) {
      this.holdUntilAuthenticated(socket.id, validation.data.conversationId);
      return;
    }
    const allowed = await this.rateLimiter.checkLimit(userIdOrToken, SOCKET_RATE_LIMITS.CONVERSATION_VIEWING);
    if (!allowed) return;

    const connected = getConnectedUser(userIdOrToken, this.connectedUsers);
    if (!connected) return;
    const { user, realUserId: userId } = connected;

    const conversationId = await normalizedConversationId(this.prisma, validation.data.conversationId);
    const participant = await resolveParticipant({
      prisma: this.prisma,
      userIdOrToken,
      conversationId,
      connectedUsers: this.connectedUsers,
    });
    if (!participant) return;

    // Même posture que l'instantané ci-dessous : sans exclusion prouvée, ce
    // socket n'apprend rien et n'annonce rien. `track` n'a donc jamais lieu
    // sur une lecture qui lève — ce qui est l'invariant dont dépendent les deux
    // rétractations : l'ensemble retenu par `SocketViewing.blockRelated` est
    // toujours un ensemble PROUVÉ.
    const blockRelated = await this.blockRelatedOf(userId);
    if (blockRelated === null) return;
    // UNE SEULE LECTURE DE GRAPPE SERT LES DEUX QUESTIONS de cette ouverture
    // (#23599) : la liste des présents, et « ce compte regardait-il déjà ? ».
    // Les poser séparément en coûterait deux pour un savoir identique, pris au
    // même instant.
    const viewers = await this.viewersOf(conversationId);
    const ghosts = (await this.blood.visibleTo(userId, [conversationId])).get(conversationId) ?? [];
    const alreadyHere = [...new Set([...viewers, ...ghosts])].filter(id => id !== userId && !blockRelated.has(id));
    socket.emit(SERVER_EVENTS.VIEWING_SNAPSHOT, { conversationId, userIds: alreadyHere });

    const opening = { socketId: socket.id, userId, conversationId };
    if (!(await sharesConversationPresence(this.privacyPreferencesService, userId, user.isAnonymous))) {
      await this.blood.open(socket.id, userId, conversationId);
      this.onOpened(opening);
      return;
    }

    // `wasHere` RESTE LOCAL, et la lecture de grappe qu'on vient de faire ne
    // l'alimente PAS (#23599, constat d'audit).
    //
    // Ce champ ne sert qu'à TAIRE une annonce d'arrivée jugée redondante. Or
    // les trois clients écrivent cette arrivée dans un ENSEMBLE — le web par
    // `withJoined` sur `arrive` —, donc une annonce en double est un no-op
    // exact, pendant qu'une annonce PERDUE ne se rattrape pas : `viewing:activity`
    // n'allume aucun point (« Sans `here`, rien ne pulse », `avatar.tsx`), il
    // ne fait pulser que ce qui est déjà là. Seul un instantané la rétablit,
    // c'est-à-dire la prochaine ouverture d'écran d'un pair ou sa reconnexion.
    //
    // Le faire décider par la grappe échangeait donc un gain NUL contre une
    // perte RÉELLE : un sac périmé sur un nœud dont la file est bloquée aurait
    // tu l'annonce de tous les autres appareils de ce compte, sur toute la
    // grappe. L'asymétrie des deux erreurs décide, pas la symétrie des deux
    // savoirs.
    // LE PLAFOND S'APPLIQUE AVANT L'INSCRIPTION, et par le site qui EFFACE
    // les deux exemplaires (#23700) — voir `evictViewedBeyondCap`.
    await this.evictViewedBeyondCap(socket.id, conversationId);
    const wasHere = this.isHereLocally(userId, conversationId);
    this.track(socket, userId, conversationId, blockRelated);
    this.onOpened(opening);
    if (wasHere) return;
    this.broadcast(SERVER_EVENTS.VIEWING_START, { userId, conversationId }, blockRelated);
  }

  private async stop(socket: Socket, data: unknown): Promise<void> {
    const validation = validateSocketEvent(SocketViewingSchema, data);
    if (!validation.success) return;
    const requested = validation.data.conversationId;
    this.release(socket.id, requested);
    // Regarder d'abord ce que la socket tient, sans lecture (#26267) : ce qui
    // a été ouvert a forcément été résolu — ObjectId rendu en minuscules, ou
    // `identifier` mis en cache par `start` — sauf quand la résolution a rendu
    // l'entrée telle quelle, forme brute alors retenue par `track`. Un arrêt
    // sur un identifiant que la socket ne tient pas, dans aucune de ces deux
    // formes, ne lit donc pas la base, quel que soit son nom.
    const held = this.heldBy(socket.id);
    const known = knownConversationId(requested);
    const conversationId = known !== undefined && held.includes(known) ? known : held.includes(requested) ? requested : undefined;
    if (!conversationId) return;
    await this.retract(socket.id, [conversationId]);
  }

  private async activity(socket: Socket, data: unknown): Promise<void> {
    const validation = validateSocketEvent(SocketViewingActivitySchema, data);
    if (!validation.success) return;
    const viewing = this.bySocket.get(socket.id);
    const userIdOrToken = this.socketToUser.get(socket.id);
    if ((!viewing && !this.blood.holds(socket.id)) || !userIdOrToken) return;

    const conversationId = await normalizedConversationId(this.prisma, validation.data.conversationId);
    if (!viewing?.conversationIds.has(conversationId) && !this.blood.holds(socket.id, conversationId)) return;
    const allowed = await this.rateLimiter.checkLimit(userIdOrToken, SOCKET_RATE_LIMITS.CONVERSATION_ACTIVITY);
    if (!allowed) return;

    // L'APPARTENANCE SE REVÉRIFIE ICI (#16654). L'entrée en mémoire ci-dessus
    // a été écrite par `viewing:start`, qui l'a gatée sur `resolveParticipant`
    // — mais elle est un INSTANTANÉ de ce moment-là, et le signal, lui, revient
    // toutes les deux secondes pendant que l'écran reste ouvert (#9061). Entre
    // les deux, un retrait, un bannissement ou un départ peut avoir eu lieu :
    // l'ancien membre continuait alors d'annoncer « je suis ici, maintenant »
    // dans un fil dont son droit d'être venait de cesser.
    //
    // C'est mot pour mot ce que `typing:start` a reçu (`StatusHandler`, #5947) :
    // « letting any authenticated user — including one removed/banned from the
    // conversation — broadcast their identity into a room they don't belong to ».
    // La frappe a été gardée ; le regard, non — il est arrivé après.
    //
    // La lecture est AMORTIE : `resolveParticipant` sert sa réponse d'un cache
    // de cinq minutes, qu'`endConversationMembership` invalide précisément à la
    // fin d'appartenance (`invalidateParticipantCache`). Elle est placée APRÈS
    // le limiteur de débit pour qu'un flot d'activité ne la convoque pas sans
    // borne.
    //
    // LE VERDICT A TROIS ÉTATS, et les deux qui comptent s'arbitrent à
    // l'opposé. `resolveParticipant` n'attrape RIEN : une panne de base LÈVE,
    // elle ne rend pas `null`. Un `null` est donc un négatif PROUVÉ — aucune
    // ligne vivante — et il ferme ; une levée est une ABSENCE DE PREUVE, elle
    // remonte au `.catch` de `listen` et n'éteint rien. C'est le bon sens pour
    // un signal de vivacité : on ne retire pas quelqu'un d'un fil sur une
    // panne. Même arbitrage, mêmes conséquences, que le jumeau `typing:start`,
    // qui expire aussi la room sur ce même négatif prouvé.
    const participant = await resolveParticipant({
      prisma: this.prisma,
      userIdOrToken,
      conversationId,
      connectedUsers: this.connectedUsers,
    });
    if (!participant) {
      // RÉTRACTER D'ABORD, ÉVINCER ENSUITE — même ordre et même raison que
      // l'extinction d'`endConversationMembership` : le `viewing:stop` voyage
      // par la room de la conversation, et il annonce aux pairs ce que leur
      // interface montre encore. Sans lui, le point resterait allumé jusqu'à
      // la fin de leur session.
      await this.retract(socket.id, [conversationId]);
      // La room est une autorisation MISE EN CACHE (#5947) : une
      // non-appartenance PROUVÉE l'expire, sinon l'ancien membre reçoit encore
      // le fil. Dans son PROPRE `try` (#6051) : l'échec de cette mesure de
      // sécurité ne doit pas emporter la rétractation qui la précède, ni
      // l'inverse.
      try {
        await expireConversationRooms(socket, conversationId);
      } catch (error) {
        logger.error('viewing:activity — expiration de la room échouée, la rétractation a eu lieu', {
          error, userId: viewing?.userId, conversationId,
        });
      }
      return;
    }

    const focus = validation.data.focus === true ? { focus: true as const } : {};
    // Un regard tenu par le registre des Sangs (#25217) pulse vers eux seuls.
    if (!viewing?.conversationIds.has(conversationId)) return this.blood.activity(socket.id, conversationId, focus);

    // LE FILTRE D'ANNONCE SE RAFRAÎCHIT (#16752). Il était écrit une fois par
    // `viewing:start` et jamais relu, alors que ce pouls revient toutes les deux
    // secondes pendant que l'écran reste ouvert : quelqu'un qui bloquait ce
    // lecteur APRÈS son ouverture continuait de voir son point pulser, sans
    // aucune borne de temps.
    //
    // Trois états, et ils se nomment : `undefined` = pas l'heure de relire ;
    // `null` = relu et RIEN PROUVÉ ; un ensemble = prouvé. Les deux premiers
    // conduisent à la même action — garder l'ensemble retenu, qui est lui aussi
    // une preuve (`track` ne l'écrit que depuis un `start` fail-closed). On
    // n'élargit JAMAIS l'audience d'une annonce sur un doute.
    const dueForRefresh = this.now() - viewing.blockRelatedAt >= BLOCK_SET_REFRESH_MS;
    const refreshed = dueForRefresh ? await this.blockRelatedOf(viewing.userId) : undefined;
    const hidden = refreshed ?? viewing.blockRelated;
    if (dueForRefresh) {
      // L'horloge avance sur toute TENTATIVE, réussie ou non : une base en
      // difficulté est interrogée une fois par minute, pas à chaque pouls.
      const current = this.bySocket.get(socket.id);
      if (current) this.bySocket.set(socket.id, { ...current, blockRelated: hidden, blockRelatedAt: this.now() });
    }

    this.broadcast(SERVER_EVENTS.VIEWING_ACTIVITY, { userId: viewing.userId, conversationId, ...focus }, hidden);
  }

  private async appState(socket: Socket, data: { foreground?: boolean } | undefined): Promise<void> {
    if (data?.foreground !== false) return;
    this.pendingBySocket.delete(socket.id);
    await this.retractAll(socket.id);
  }

  /**
   * À l'authentification, après l'entrée dans les rooms : le client vient de
   * vider ce qu'il savait, la passerelle lui redit qui est ICI dans chacune de
   * ses conversations — sans attendre que ces pairs rouvrent leur écran.
   */
  async emitRoomSnapshots(socket: Socket): Promise<void> {
    const userIdOrToken = this.socketToUser.get(socket.id);
    if (!userIdOrToken) return;
    const connected = getConnectedUser(userIdOrToken, this.connectedUsers);
    if (!connected) return;
    const { realUserId: userId } = connected;

    // L'ÉNUMÉRATION DES CANDIDATES RESTE LOCALE (#23692) — limite DÉCLARÉE du
    // lot #23599, pas un oubli. La seule borne disponible serait les rooms de
    // ce socket, c'est-à-dire TOUTES ses conversations
    // (`joinUserConversations` les joint à l'authentification) : une lecture
    // par conversation à chaque authentification coûterait une quantité qui
    // croît avec l'APPARTENANCE, l'inverse de l'arbitrage de
    // `conversationRoomOccupants`. Une conversation regardée uniquement depuis
    // un autre nœud n'est donc pas candidate ; dès qu'elle a UN lecteur local,
    // les lecteurs distants sont nommés par `viewersOf`.
    const occupied = [...new Set([...this.byConversation.keys(), ...this.blood.conversations()])].filter(id => socket.rooms.has(ROOMS.conversation(id)));
    if (occupied.length === 0) return;

    // FAIL-CLOSED (#16752) : sans exclusion PROUVÉE, aucun instantané ne part.
    // Ce qui suit est la liste NOMINATIVE des gens présents dans chacune des
    // conversations de ce socket — renoncer coûte un point « ici » qui
    // s'allumera au prochain `viewing:start` d'un pair ; servir non filtré
    // coûte un secret qui ne se retire pas.
    //
    // Le `user.isAnonymous ? new Set() :` qui enveloppait cet appel redisait au
    // SITE la règle que `blockRelatedOf` porte déjà — et il ne la redisait
    // qu'ici, si bien que les deux appels de la même loi n'avaient pas la même
    // forme. C'est exactement de cette famille d'écart qu'est né #16752.
    const blockRelated = await this.blockRelatedOf(userId);
    if (blockRelated === null) return;
    // EN PARALLÈLE, et non en série (#23599, constat d'audit) : cette boucle
    // était SYNCHRONE avant le lot, et elle paie désormais une lecture de
    // grappe par conversation candidate, à l'intérieur de la file `inOrder` de
    // ce socket — donc tout `viewing:start` qu'il envoie attend derrière elle.
    // `occupied` n'est borné que par le nombre de ses fils qui ont un lecteur
    // local : en série, N échéances d'une seconde se SUIVENT.
    const ghosts = await this.blood.visibleTo(userId, occupied);
    const perConversation = await Promise.all(
      occupied.map(async conversationId => ({
        conversationId,
        userIds: [...new Set([...(await this.viewersOf(conversationId)), ...(ghosts.get(conversationId) ?? [])])]
          .filter(id => id !== userId && !blockRelated.has(id)),
      })),
    );
    for (const { conversationId, userIds } of perConversation) {
      if (userIds.length > 0) socket.emit(SERVER_EVENTS.VIEWING_SNAPSHOT, { conversationId, userIds });
    }
  }

  /**
   * Bornée : un socket non authentifié ne doit pas pouvoir faire grossir la
   * mémoire de la passerelle. Un écran n'affiche qu'une conversation à la
   * fois ; seules les dernières ouvertures comptent.
   */
  private holdUntilAuthenticated(socketId: string, conversationId: string): void {
    this.pendingBySocket.set(socketId, withPendingOpening(this.pendingBySocket.get(socketId), conversationId));
  }

  private release(socketId: string, conversationId: string): void {
    const remaining = withoutPendingOpening(this.pendingBySocket.get(socketId), conversationId);
    if (remaining) this.pendingBySocket.set(socketId, remaining);
    else this.pendingBySocket.delete(socketId);
  }

  private async retractAll(socketId: string): Promise<void> {
    await this.retract(socketId, this.heldBy(socketId));
  }

  /** Tout ce que cette socket tient ouvert, regard de fantôme compris. */
  private heldBy(socketId: string): string[] {
    return [...new Set([...(this.bySocket.get(socketId)?.conversationIds ?? []), ...this.blood.heldBy(socketId)])];
  }

  /** Rétracte, puis dit ce qui s'est VRAIMENT refermé : un arrêt sur une conversation non tenue ne réveille rien. */
  private async retract(socketId: string, conversationIds: readonly string[]): Promise<void> {
    const held = this.heldBy(socketId);
    const closing = conversationIds.filter(id => held.includes(id));
    if (closing.length === 0) return;
    await this.retractHeld(socketId, closing);
    this.onClosed(closing);
  }

  /**
   * **CE QUI REMPLACE L'ATOMICITÉ QUE LA LECTURE DE GRAPPE A RETIRÉE** (#23687,
   * suivi de #23599).
   *
   * Cette unité MUTE le registre de façon synchrone (`untrack`), puis `await`
   * une lecture de grappe, puis décide de diffuser. Avant #23599 il n'y avait
   * pas d'`await` entre la mutation et la décision : l'atomicité vis-à-vis de
   * la boucle d'événements était GRATUITE, et trois sites du fichier en
   * tiraient leur correction — l'un d'eux l'ayant même écrite.
   *
   * > **Rendre une lecture asynchrone n'est pas un changement de signature :
   * > c'est l'ouverture d'une fenêtre d'entrelacement.** La question à poser
   * > n'est pas « qui appelle cette fonction ? » mais **« quel invariant son
   * > appelant tire-t-il du fait qu'elle rend tout de suite ? »**
   *
   * Deux mécanismes la ferment, et il en faut DEUX parce que les gestes
   * concurrents n'ont pas la même file :
   *
   * 1. **MÊME socket — la file `inOrder`.** Tous les points d'entrée qui
   *    atteignent `retract` passent par elle (mesuré : `handleStop`,
   *    `handleActivity`, `handleAppState`, `handleStart` — donc
   *    `evictViewedBeyondCap` — et `handleSocketDisconnecting`). Un
   *    `viewing:start` du même socket ne peut donc pas s'appliquer dans la
   *    fenêtre : il attend. **Ajouter un appelant de `retract` hors de la file
   *    rouvre la fenêtre que #9052 a fermée**, et le témoin de la suite
   *    d'entrelacement tombe.
   * 2. **AUTRE socket du même compte — la RELECTURE de la carte locale.**
   *    `isHereGiven` interroge `isHereLocally` APRÈS l'`await`, donc sur la
   *    carte VIVANTE : un second appareil local qui s'inscrit dans la fenêtre
   *    est vu, et la rétractation se tait. Capturer ce verdict AVANT l'`await`
   *    le perdrait — la lecture de grappe ne peut pas le rattraper, sa réponse
   *    étant un INSTANTANÉ pris à l'appel.
   *
   * **Ce qui RESTE ouvert, et sa polarité est la sûre** : à plus d'un nœud, un
   * appareil DISTANT qui s'inscrit dans la fenêtre échappe aux deux — à
   * l'instantané parce qu'il est postérieur, à la carte locale parce qu'il est
   * ailleurs. Le `stop` part alors en trop, et le point se perd jusqu'au
   * prochain instantané. C'est l'arbitrage instruit par #23599 (un point éteint
   * à tort se contente de ne rien dire ; un point allumé à tort AFFIRME qu'une
   * personne regarde), et aucune lecture ne peut le fermer : une lecture
   * répond pour l'instant où elle part. Suivi : #23687.
   */
  private async retractHeld(socketId: string, conversationIds: readonly string[]): Promise<void> {
    this.blood.close(socketId, conversationIds);
    const viewing = this.bySocket.get(socketId);
    if (!viewing) return;
    const leaving = conversationIds.filter(id => viewing.conversationIds.has(id));
    if (leaving.length === 0) return;

    this.untrack(socketId, leaving);
    // Le registre de grappe de CETTE socket vient d'être vidé par `untrack`,
    // avant toute lecture — l'ordre compte, et l'exclusion ci-dessous le rend
    // structurel plutôt que supposé (cf. `viewingPeerDevices`).
    const peers = await this.peerDevices(viewing.userId, new Set([socketId]));
    const left = leaving.filter(id => !this.isHereGiven(viewing.userId, id, peers));
    if (left.length === 0) return;

    // UNE RÉTRACTATION NE SE FILTRE PAS (#16752), et c'est le MÊME arbitrage
    // qu'au jumeau de la position.
    //
    // Qui affiche le point « ici » de ce lecteur ? Ceux à qui un `viewing:start`
    // ou un instantané est parvenu. Cet ensemble n'est PAS le complément du
    // filtre d'annonce : il dépend de l'instant de chaque annonce, du nombre
    // d'appareils de ce compte, d'un rafraîchissement arrivé entre-temps. Le
    // serveur ne peut le connaître qu'en tenant une algèbre d'intersections à
    // travers toutes les annonces — et une erreur, dans ce sens-là, laisse un
    // point ALLUMÉ chez un pair bloqué pour toute sa session, sans recours.
    //
    // Le filtre inverse concède `{userId, conversationId}` à un CO-PARTICIPANT,
    // une fois par fermeture d'écran. Entre les deux, le choix n'est pas serré.
    //
    // Une première version de ce lot excluait l'ensemble retenu et appelait
    // l'UNION des ensembles de plusieurs appareils « la posture la plus
    // fermée » : c'était faux dans le sens qui compte — « n'a RIEN reçu » est
    // l'INTERSECTION, et l'union laissait donc le point allumé.
    for (const conversationId of left) {
      this.broadcast(SERVER_EVENTS.VIEWING_STOP, { userId: viewing.userId, conversationId }, new Set());
    }
  }

  private broadcast(
    event: typeof SERVER_EVENTS.VIEWING_START | typeof SERVER_EVENTS.VIEWING_STOP | typeof SERVER_EVENTS.VIEWING_ACTIVITY,
    payload: ViewingEvent,
    blockRelated: ReadonlySet<string>,
  ): void {
    // #21081 — des ROOMS PERSONNELLES, et non les `socket.id` lus dans
    // `userSockets` : cette carte est un état de PROCESSUS, donc muette sur les
    // sockets des autres nœuds, alors que l'émission les traverse par le
    // redis-adapter. Un pair bloqué connecté ailleurs recevait le regard.
    // L'exclusion par room est résolue PAR CHAQUE NŒUD, et une room sans
    // socket n'exclut rien — la substitution ne change donc rien à un nœud
    // unique, et ferme la fuite au-delà.
    const excluded = [payload.userId, ...blockRelated].map(id => ROOMS.user(id));
    try {
      this.io.to(ROOMS.conversation(payload.conversationId)).except(excluded).emit(event, payload);
    } catch (error) {
      logger.error('viewing broadcast failed', { error, event, conversationId: payload.conversationId });
    }
  }

  private blockRelatedOf(userId: string): Promise<ReadonlySet<string> | null> {
    return blockRelatedOf({
      prisma: this.prisma,
      connectedUsers: this.connectedUsers,
      userId,
      onError: error => logger.error('viewing block lookup failed', { error, userId }),
    });
  }

  /**
   * QUI regarde cette conversation — SUR LA GRAPPE depuis #23599.
   *
   * **UNION du savoir local et de la lecture prouvée, jamais substitution.** La
   * lecture de grappe inclut déjà les sockets de ce nœud, donc l'union est
   * d'ordinaire égale à la lecture seule ; elle garde la propriété qui compte —
   * **la dégradation est MONOTONE** : un `unproven` rend exactement la liste
   * d'avant le lot, jamais moins. Une liste de présence échoue en montrant
   * moins ; ce lot ne peut donc rien casser qui marchait.
   */
  private async viewersOf(conversationId: string): Promise<string[]> {
    const local = [...(this.byConversation.get(conversationId)?.keys() ?? [])];
    const cluster = await clusterViewersOf({
      io: this.io,
      conversationId,
      // `enhancedLogger` rend `{}` pour un `Error` : le message se passe à
      // PLAT, sinon le journal ne dit pas pourquoi un point a disparu.
      onError: error => logger.warn('viewing cluster read failed', { conversationId, cause: String(error) }),
      onDeadline: () => logger.warn('viewing cluster read timed out', { conversationId }),
      onSocketWithoutPersonalRoom: socketId =>
        logger.warn('viewing socket without a personal room is not named', { socketId, conversationId }),
    });
    if (cluster.kind === 'unproven') return local;
    return [...new Set([...local, ...cluster.userIds])];
  }

  /**
   * LA SONDE (#14147, #23599) : « ce compte tient-il ouverte l'UNE de ces
   * conversations ? », sur la grappe.
   *
   * **UNE lecture pour TOUS les identifiants**, et aucune quand le savoir local
   * suffit. Son appelant (`batteryContextReaderOf`) la pose par LECTEUR d'un
   * éventail, donc le coût d'une question qui se multiplierait par le nombre de
   * conversations partagées serait payé autant de fois qu'il y a de lecteurs.
   *
   * Ne rejette pas : `unproven` répond `false`, comme avant le lot, où un
   * lecteur d'un autre nœud était de toute façon invisible.
   */
  private async isViewingAny(userId: string, conversationIds: readonly string[]): Promise<boolean> {
    if (conversationIds.some(id => this.isHereLocally(userId, id))) return true;
    // Aucune socket à exclure : la question ne vient d'aucune socket — c'est un
    // service qui la pose, hors de tout geste de ce compte.
    const peers = await this.peerDevices(userId, new Set());
    return conversationIds.some(id => this.isHereGiven(userId, id, peers));
  }

  /** Ce compte a-t-il la conversation OUVERTE sur ce nœud, fantôme compris ? L'épiage se tait alors (#26256). */
  isOpenHere(userId: string, conversationId: string): boolean {
    return this.isHereLocally(userId, conversationId) || this.blood.isHere(userId, conversationId);
  }

  /** La même question sur la grappe ; un fantôme d'un AUTRE nœud n'y est pas connu, son registre étant local (#25217). */
  async isOpen(userId: string, conversationId: string): Promise<boolean> {
    return this.isOpenHere(userId, conversationId) || this.isViewingAny(userId, [conversationId]);
  }

  /** Ce que CE PROCESSUS sait — la moitié qu'aucune panne de Redis ne retire. */
  private isHereLocally(userId: string, conversationId: string): boolean {
    return (this.byConversation.get(conversationId)?.get(userId)?.size ?? 0) > 0;
  }

  /**
   * « CE COMPTE REGARDE-T-IL ENCORE, DEPUIS UN DE SES APPAREILS ? » — LE SITE
   * UNIQUE DE LA COMPOSITION (#23599).
   *
   * | ce qu'on sait | verdict | ce que ça valait AVANT le lot |
   * |---|---|---|
   * | un appareil LOCAL regarde | taire la rétractation | identique — aucune E/S |
   * | la grappe PROUVE qu'un appareil distant regarde | taire | **le défaut** : on rétractait |
   * | la grappe PROUVE que non | rétracter | identique |
   * | la grappe n'a rien prouvé | rétracter | identique |
   * | la grappe PROUVE à TORT — un sac périmé sur un nœud dont la file est bloquée | taire | **PIRE qu'avant**, et ce lot ne le ferme pas |
   *
   * **La cinquième ligne manquait à la première rédaction de ce lot**, qui
   * écrivait « la dégradation est MONOTONE » comme un absolu. Elle ne l'est
   * que des trois états d'une lecture — tenue, rejetée, non settle — et pas
   * d'une lecture TENUE dont la réponse est fausse. Un `unproven` rend bien le
   * verdict d'avant ; un sac périmé rend le contraire, et il silence alors les
   * rétractations de ce compte sur TOUTE la grappe depuis un seul nœud en
   * difficulté. Rien ici ne l'empêche structurellement : un sac ne porte pas
   * d'horloge, et un nœud ne peut pas écrire celui d'une socket qu'il
   * n'héberge pas. Suivi : voir la décision du lot.
   *
   * Le savoir local est interrogé D'ABORD, et pas seulement par économie :
   * c'est le seul des deux qu'une indisponibilité de Redis ne retire pas.
   *
   * **`unproven` RÉTRACTE — fail-OPEN — et c'est l'arbitrage inverse de
   * `blockRelatedOf`, trois cents lignes plus haut.** Là-bas une
   * CONFIDENTIALITÉ (la liste NOMINATIVE des présents), dont le pire cas n'est
   * pas borné ; ici un signal d'UX.
   *
   * **Et la raison n'est pas celle qu'on croirait.** La première rédaction de
   * ce lot écrivait « un point rétracté en trop se rallume au prochain
   * `viewing:activity` de son porteur, dans les deux secondes » : c'est FAUX,
   * et vérifié chez le client — `viewing:activity` n'allume aucun point, il
   * fait pulser ce qui est déjà là (« Sans `here`, rien ne pulse »,
   * `apps/web/src/components/avatar.tsx`), et son `stir` n'écrit que
   * `activeByConversation`. **Aucune des deux erreurs ne se rattrape d'elle-même** :
   * seul un INSTANTANÉ corrige l'ensemble dans les deux sens, c'est-à-dire la
   * prochaine ouverture d'écran d'un pair ou sa reconnexion.
   *
   * Ce qui décide est donc, dans cet ordre : (1) rétracter est le verdict
   * d'AVANT le lot, donc le seul qui ne puisse rien casser qui marchait ;
   * (2) entre deux erreurs qu'un instantané seul corrige, un point allumé
   * AFFIRME faussement qu'une personne regarde, là où un point éteint se
   * contente de ne rien dire.
   *
   * Il prend la lecture DÉJÀ FAITE plutôt que de la faire, parce que deux
   * appelants en ont besoin pour N conversations d'un seul geste (la fermeture
   * d'un socket, la sonde) et qu'une lecture par conversation serait N lectures
   * pour un savoir que la même rend d'un coup.
   *
   * Et il est unique parce que la règle était écrite à TROIS endroits à la
   * première rédaction de ce lot : « une règle qui doit être retapée à chaque
   * site est une règle qu'un site finira par ne pas avoir », et celle-ci décide
   * si un point de présence s'éteint.
   */
  private isHereGiven(userId: string, conversationId: string, peers: ViewingPeerDevices): boolean {
    if (this.isHereLocally(userId, conversationId)) return true;
    if (peers.kind === 'unproven') return false;
    return peers.conversationIds.has(conversationId);
  }

  /**
   * UNE lecture pour TOUTES les conversations d'un même geste : une socket qui
   * referme N écrans d'un coup (son départ) interroge la grappe une fois.
   */
  private peerDevices(userId: string, exceptSocketIds: ReadonlySet<string>) {
    return viewingPeerDevices({
      io: this.io,
      personalRoomKey: userId,
      exceptSocketIds,
      onError: error => logger.warn('viewing peer-device read failed', { userId, cause: String(error) }),
      onDeadline: () => logger.warn('viewing peer-device read timed out', { userId }),
    });
  }

  /**
   * LE PLAFOND DU REGISTRE, APPLIQUÉ PAR LE SITE QUI EFFACE LES DEUX
   * EXEMPLAIRES (#23700).
   *
   * **L'issue prescrivait `track`, et la mesure l'a retourné.** `track` est
   * bien le site unique qui ÉCRIT les deux exemplaires, donc le seul endroit
   * d'où un plafond ne peut pas les faire diverger — mais il est SYNCHRONE, et
   * un plafond qui se contente de laisser tomber la plus ancienne entrée
   * introduit le symptôme que toute cette feature existe pour supprimer :
   *
   * - `retract` ne diffuse `viewing:stop` que pour les conversations que la
   *   carte porte ENCORE (`leaving`), donc un `viewing:stop` ultérieur du
   *   client sur une entrée silencieusement tombée ne diffuse RIEN ;
   * - `handleSocketDisconnecting` rétracte `[...viewing.conversationIds]`,
   *   donc l'entrée tombée n'est pas rétractée non plus au départ de la socket ;
   * - et aucun client n'expire une présence de lui-même — `viewing:activity`
   *   « n'allume aucun point, il fait pulser ce qui est déjà là ».
   *
   * Le point « ici » resterait donc ALLUMÉ chez les pairs jusqu'à leur
   * prochain instantané. D'où le plafond par le site qui EFFACE les deux
   * exemplaires : `retract`, qui passe par `untrack` (carte, index, sac) puis
   * diffuse la rétractation sous la MÊME règle qu'une fermeture d'écran — un
   * autre appareil du compte qui tient encore l'évincée la TAIT.
   *
   * Appelé avant `track`, et seulement là : c'est le seul chemin qui fasse
   * GROSSIR le registre (`afterAuthentication` rejoue ses ouvertures en
   * attente par ce même `start`).
   *
   * L'ordre d'un `Set` est celui de l'insertion : la tête est la plus ancienne.
   * Une ouverture DÉJÀ tenue ne fait rien grossir, donc n'évince rien — le
   * plafond compte des conversations, pas des gestes.
   */
  private async evictViewedBeyondCap(socketId: string, incoming: string): Promise<void> {
    const current = [...(this.bySocket.get(socketId)?.conversationIds ?? [])];
    if (current.includes(incoming)) return;
    const overflow = current.slice(0, current.length - MAX_VIEWED_CONVERSATIONS + 1);
    if (overflow.length === 0) return;
    logger.warn('viewing registry capped', { socketId, cap: MAX_VIEWED_CONVERSATIONS, evicted: overflow.length });
    await this.retract(socketId, overflow);
  }

  private track(socket: ViewingCarrier, userId: string, conversationId: string, blockRelated: ReadonlySet<string>): void {
    const socketId = socket.id;
    const current = this.bySocket.get(socketId)?.conversationIds ?? new Set<string>();
    this.bySocket.set(socketId, {
      userId,
      carrier: socket,
      conversationIds: new Set([...current, conversationId]),
      blockRelated,
      blockRelatedAt: this.now(),
    });
    // LE SEUL SITE QUI ÉCRIVE LE REGISTRE DE GRAPPE (#23599) — comme `untrack`
    // est le seul qui l'efface. Deux exemplaires du même savoir dans un dépôt
    // dont la règle est « UNE source de vérité », et c'est délibéré : la carte
    // d'instance est le seul des deux qu'une indisponibilité de Redis ne
    // retire pas. Ce qui rend la dualité tenable est qu'un seul site écrit les
    // deux, donc leur divergence est structurellement impossible.
    noteViewing(socket, conversationId);
    const users = this.byConversation.get(conversationId) ?? new Map<string, Set<string>>();
    users.set(userId, new Set([...(users.get(userId) ?? []), socketId]));
    this.byConversation.set(conversationId, users);
  }

  private untrack(socketId: string, conversationIds: readonly string[]): void {
    const viewing = this.bySocket.get(socketId);
    if (!viewing) return;
    noteViewingStopped(viewing.carrier, conversationIds);
    conversationIds.forEach(conversationId => this.untrackIndex(conversationId, viewing.userId, socketId));
    const remaining = [...viewing.conversationIds].filter(id => !conversationIds.includes(id));
    if (remaining.length === 0) {
      this.bySocket.delete(socketId);
      return;
    }
    this.bySocket.set(socketId, { ...viewing, conversationIds: new Set(remaining) });
  }

  private untrackIndex(conversationId: string, userId: string, socketId: string): void {
    const users = this.byConversation.get(conversationId);
    const sockets = [...(users?.get(userId) ?? [])].filter(id => id !== socketId);
    if (!users) return;
    if (sockets.length > 0) users.set(userId, new Set(sockets));
    else users.delete(userId);
    if (users.size === 0) this.byConversation.delete(conversationId);
  }
}
