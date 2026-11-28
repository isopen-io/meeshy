import type { MeeshySocket as Socket } from '../typed-socket';
import { joinE2EEDeviceRoom } from '../../services/e2ee/device-room';
import { joinUserConversations, joinConversationRoomsWithRetry } from './join-user-conversations';
import { joinPersonalRoomsWithRetry, ROOMS_UNAVAILABLE } from './join-personal-rooms';
import { PrismaClient, CallEndReason } from '@meeshy/shared/prisma/client';
import { StatusService } from '../../services/StatusService';
import { MaintenanceService } from '../../services/MaintenanceService';
import { CallService, CallAlreadyEndedError } from '../../services/CallService';
import type { DisconnectParticipation } from '../CallEventsHandler';
import { hashSessionToken } from '../../utils/session-token';
import { SOCKET_SESSION_ID } from '../disconnectSession';
import { extractJWTToken, extractSessionToken, type SocketUser } from '../utils/socket-helpers';
import { recordSocketReachability, liveSocketsOf, withCombinedReachability } from '../socketReachability';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import jwt from 'jsonwebtoken';
import { validateSocketEvent } from '../../middleware/validation.js';
import { SocketAuthenticateSchema } from '../../validation/socket-event-schemas.js';
import type { SessionBoundTokenPayload } from '../../services/auth/session-jwt';
import { sessionAdmissionRefusal } from '../../services/auth/session-admission';
import { getSocketRateLimiter, SOCKET_RATE_LIMITS } from '../../utils/socket-rate-limiter.js';
import { resolveUserLanguagesOrdered } from '@meeshy/shared/utils/conversation-helpers';
import { enhancedLogger } from '../../utils/logger-enhanced.js';
import { liveSessionFilter, requiresLiveSession } from './live-session-gate';
import { readClientSessionAuth } from '@meeshy/shared/utils/client-session';
import { recordSessionClientInfo } from '../../services/auth/session-client-info';
import { ACTIVATION_SELECT, isActivationBlocked } from '../../services/auth/account-activation';
import { scheduleContactRecentlyActiveAnnouncement } from '../../services/notifications/contact-recently-active';
import { guardedTimeout } from '../../utils/guarded-timer.js';
import { scheduleTokenExpiry } from './tokenExpiryWatch';
import { attestedSocketAddress } from '../utils/attested-address';
import { resolveTrustProxy } from '../../config/trust-proxy';
import { loadGuestShareLinkGate } from '../../services/shareLinkReadGate';
import { guestAccessEnd } from '../../services/guestAccessEnd';
import { GuestLinkWatch, refuseExpiredGuestLink, refuseRevokedGuest } from './guestLinkWatch';
import { accountIsDeleted, type DeletedAccountReader } from '../../services/auth/account-deleted';
import { AUTH_ERROR_CODES } from '../../utils/auth-error-codes';
import { LIVE_CALL_PARTICIPATION } from '../../services/calls/liveCallParticipations';
import { PresenceForeground } from '../presence-foreground';
import { refuseSocketBelowAppVersionFloor } from '../../middleware/app-version-floor';
import { noteBatteryAlive, sessionIdOfSocket } from './BatteryHandler';
import { notePhoneSignOfLife } from './PhoneReachabilityHandler';
import { noteInactivitySignOfActivity } from './InactivityHandler';

const logger = enhancedLogger.child({ module: 'AuthHandler' });

export interface AuthHandlerDependencies {
  prisma: PrismaClient;
  statusService: StatusService;
  maintenanceService: MaintenanceService;
  callService: CallService;
  connectedUsers: Map<string, SocketUser>;
  socketToUser: Map<string, string>;
  userSockets: Map<string, Set<string>>;
  /**
   * Callback fourni par MeeshySocketIOManager pour émettre le snapshot de présence
   * juste après que l'utilisateur a joint ses conversations. Reçoit le socket + le userId
   * du nouvel arrivant. Si null/undefined, le snapshot est silencieusement skippé
   * (rétrocompat).
   */
  emitPresenceSnapshot?: (socket: Socket, userId: string, isAnonymous: boolean) => Promise<void>;
  /**
   * « Est dans la conversation » (#8892) : redit à l'arrivant, une fois ses
   * rooms jointes, qui a déjà l'écran de chacune de ses conversations ouvert.
   */
  emitViewingSnapshots?: (socket: Socket) => Promise<void>;
  /**
   * CALL-RESILIENCE (Vague 44) — broadcasts PARTICIPANT_LEFT/call:ended for the
   * anonymous-guest auto-leave below. Injected by MeeshySocketIOManager (owns
   * `io` and `CallEventsHandler`), curried down to
   * `CallEventsHandler.broadcastParticipantLeftResult`. Optional so unit tests
   * constructing AuthHandler directly don't need to stub Socket.IO — leaveCall
   * itself still runs unconditionally either way, only the broadcast fanout is
   * skipped when absent.
   */
  broadcastCallParticipantLeft?: (opts: {
    leftSession: Awaited<ReturnType<CallService['leaveCall']>>;
    participation: DisconnectParticipation;
    userId: string;
  }) => Promise<void>;
  /**
   * CALL-RESILIENCE — force-cleanup fallback when `leaveCall` rejects for one
   * of the participations below, curried down to
   * `CallEventsHandler.forceCleanupParticipationAfterLeaveFailure`. The
   * registered-user path already had this fallback (a failed leave stamps
   * `leftAt` directly and force-ends the session); this anonymous path only
   * logged, so a guest whose leave hit a DB error stayed a zombie participant
   * until the ~120s GC. Optional, same rationale as the callback above.
   */
  forceCleanupCallParticipant?: (opts: {
    participation: DisconnectParticipation;
    userId: string;
    leaveError: unknown;
  }) => Promise<void>;
  /**
   * Vague 182 (#4202/Vague 181 follow-up) — idempotent no-op counterpart to
   * `forceCleanupCallParticipant` above, curried down to
   * `CallEventsHandler.absorbAlreadyEndedLeave`. `leaveCall()` throws
   * `CallAlreadyEndedError` when this leave lost the race to a concurrent
   * terminal write, not when it genuinely failed — the call is already
   * correctly closed by whichever path won. Optional, same rationale as the
   * callbacks above.
   */
  absorbAlreadyEndedCallLeave?: (opts: { callId: string; error: CallAlreadyEndedError }) => Promise<void>;
  /** L'horloge du délai de grâce de l'adresse (#8238) — injectée par les témoins. */
  now?: () => Date;
}

export class AuthHandler {
  private prisma: PrismaClient;
  private statusService: StatusService;
  private maintenanceService: MaintenanceService;
  private callService: CallService;
  private connectedUsers: Map<string, SocketUser>;
  private socketToUser: Map<string, string>;
  private userSockets: Map<string, Set<string>>;
  private emitPresenceSnapshot?: (socket: Socket, userId: string, isAnonymous: boolean) => Promise<void>;
  private emitViewingSnapshots?: (socket: Socket) => Promise<void>;
  private broadcastCallParticipantLeft?: AuthHandlerDependencies['broadcastCallParticipantLeft'];
  private forceCleanupCallParticipant?: AuthHandlerDependencies['forceCleanupCallParticipant'];
  private absorbAlreadyEndedCallLeave?: AuthHandlerDependencies['absorbAlreadyEndedCallLeave'];
  private readonly now: () => Date;

  /** #10437, #10440, #10443 — la relecture du lien et de la participation de chaque socket invité. */
  private readonly guestLinkWatch: GuestLinkWatch;

  /** #10575 — présent tant qu'une socket est au premier plan (`presence-foreground.ts`). */
  private readonly foreground: PresenceForeground;

  constructor(deps: AuthHandlerDependencies) {
    this.prisma = deps.prisma;
    this.guestLinkWatch = new GuestLinkWatch(deps.prisma);
    this.statusService = deps.statusService;
    this.maintenanceService = deps.maintenanceService;
    this.callService = deps.callService;
    this.connectedUsers = deps.connectedUsers;
    this.socketToUser = deps.socketToUser;
    this.userSockets = deps.userSockets;
    this.emitPresenceSnapshot = deps.emitPresenceSnapshot;
    this.emitViewingSnapshots = deps.emitViewingSnapshots;
    this.broadcastCallParticipantLeft = deps.broadcastCallParticipantLeft;
    this.forceCleanupCallParticipant = deps.forceCleanupCallParticipant;
    this.absorbAlreadyEndedCallLeave = deps.absorbAlreadyEndedCallLeave;
    this.now = deps.now ?? (() => new Date());
    this.foreground = new PresenceForeground({
      socketsOf: (userKey) => this.userSockets.get(userKey),
      announceAway: (userKey) => this.announcePresence(userKey, false),
      announceBack: (userKey) => this.announcePresence(userKey, true),
      logger,
    });
  }

  /** La présence RUNTIME d'un id (userId, ou participantId d'un invité) : une socket au premier plan. */
  isPresent(userKey: string): boolean {
    return this.foreground.isPresent(userKey);
  }

  /** `presence:app-state` (#10575) — une charge sans booléen ne déclare rien. */
  async handleAppState(socket: Socket, data?: { foreground?: unknown }): Promise<void> {
    if (typeof data?.foreground !== 'boolean') return;
    this.foreground.noteAppState(socket.id, this.socketToUser.get(socket.id), data.foreground);
  }

  private announcePresence(userKey: string, isOnline: boolean): void {
    const announce = this.connectedUsers.get(userKey)?.isAnonymous
      ? this.maintenanceService.updateAnonymousOnlineStatus(userKey, isOnline, true)
      : this.maintenanceService.updateUserOnlineStatus(userKey, isOnline, true);
    announce.catch((error) => logger.error('presence foreground announce failed', { userId: userKey, isOnline, error }));
  }

  async handleTokenAuthentication(socket: Socket): Promise<void> {
    try {
      const token = extractJWTToken(socket);
      const sessionToken = extractSessionToken(socket);

      if (!token && !sessionToken) {
        logger.warn('socket sans token — déconnexion dans 10s si non authentifié', { socketId: socket.id });
        const authTimeout = guardedTimeout({ name: 'socket-auth-timeout', afterMs: 10_000, logger, run: () => {
          if (!this.socketToUser.has(socket.id)) {
            logger.warn('socket toujours non authentifié après 10s — déconnexion', { socketId: socket.id });
            socket.disconnect(true);
          }
        } });
        socket.on('disconnect', () => clearTimeout(authTimeout));
        return;
      }

      if (sessionToken && !token) {
        await this._authenticateAnonymousUser(socket, sessionToken);
        return;
      }

      if (token) {
        await this._authenticateJWTUser(socket, token);
        return;
      }
    } catch (error) {
      if (error instanceof jwt.TokenExpiredError) {
        logger.info('token expired on socket connect', { socketId: socket.id });
        socket.emit(SERVER_EVENTS.AUTH_TOKEN_EXPIRED, { code: 'token_expired', message: 'JWT token has expired' });
        socket.disconnect(true);
        return;
      }
      logger.error('erreur authentification automatique', { error });
      socket.emit(SERVER_EVENTS.ERROR, { message: 'Authentication failed' });
      socket.disconnect(true);
    }
  }

  async handleManualAuthentication(
    socket: Socket,
    data: { userId?: string; sessionToken?: string; language?: string; token?: string }
  ): Promise<void> {
    try {
      const schemaValidation = validateSocketEvent(SocketAuthenticateSchema, data);
      if (schemaValidation.success === false) {
        socket.emit(SERVER_EVENTS.ERROR, { message: schemaValidation.error });
        return;
      }
      const validated = schemaValidation.data;

      // Rate-limit auth attempts by IP to prevent credential stuffing.
      // Key: the ATTESTED client address (audit #9608, P3) — the same value as
      // REST's `request.ip`. `handshake.address` is Traefik's, one bucket for all.
      const clientIp = attestedSocketAddress(socket.handshake, resolveTrustProxy()) ?? socket.id;
      const rateLimiter = getSocketRateLimiter();
      const allowed = await rateLimiter.checkLimit(clientIp, SOCKET_RATE_LIMITS.SOCKET_AUTH);
      if (!allowed) {
        logger.warn('socket auth rate limit exceeded', { ip: clientIp, socketId: socket.id });
        socket.emit(SERVER_EVENTS.ERROR, { message: 'Too many authentication attempts. Please wait before retrying.', code: 'RATE_LIMIT_EXCEEDED' });
        socket.disconnect(true);
        return;
      }

      const { sessionToken, language, token } = validated;

      if (!token && !sessionToken) {
        socket.emit(SERVER_EVENTS.ERROR, { message: 'token or sessionToken required' });
        return;
      }

      if (sessionToken && !token) {
        await this._authenticateAnonymousUser(socket, sessionToken, language);
        return;
      }

      if (token) {
        await this._authenticateJWTUser(socket, token);
        return;
      }
    } catch (error) {
      if (error instanceof jwt.TokenExpiredError) {
        logger.info('token expired on manual auth', { socketId: socket.id });
        socket.emit(SERVER_EVENTS.AUTH_TOKEN_EXPIRED, { code: 'token_expired', message: 'JWT token has expired' });
        socket.disconnect(true);
        return;
      }
      logger.error('erreur authentification manuelle', { error });
      socket.emit(SERVER_EVENTS.ERROR, { message: 'Authentication failed' });
      socket.disconnect(true);
    }
  }

  private async _authenticateJWTUser(socket: Socket, token: string): Promise<void> {
    const jwtSecret = process.env.JWT_SECRET;
    if (!jwtSecret) {
      throw new Error('JWT_SECRET non configuré');
    }

    const decoded = jwt.verify(token, jwtSecret) as Pick<SessionBoundTokenPayload, 'userId' | 'exp' | 'sid'>;
    const userId = decoded.userId;

    if (refuseSocketBelowAppVersionFloor(socket)) return;

    // #10493 — la loi du REST (#10328) : la session NOMMÉE par le jeton doit
    // vivre. Inconnue, révoquée, échue ⇒ refus ; jeton sans `sid` ⇒ butoir
    // daté de #4264, fermé ; charge d'usage (`action`, `aud`) ⇒ refus. Posée
    // avant la lecture du profil. Une lecture qui lève remonte au `catch` de
    // l'appelant : socket fermé, sans annoncer une révocation non prouvée.
    //
    // La purge d'un compte SUPPRIME ses sessions : son jeton nomme donc une
    // session absente. La signature étant vérifiée, le refus garde alors le
    // code de #10264, qui fait purger ce compte à l'appareil.
    const refus = await sessionAdmissionRefusal(this.prisma, {
      claims: decoded,
      userId,
      now: this.now(),
    });
    if (refus && (await accountIsDeleted(this.prisma as unknown as DeletedAccountReader, userId))) {
      socket.emit(SERVER_EVENTS.ERROR, { message: 'Account disabled', code: AUTH_ERROR_CODES.ACCOUNT_DELETED, accountId: userId });
      socket.disconnect(true);
      return;
    }
    if (refus) {
      logger.info('socket refusé — la session nommée par le jeton ne vit plus', {
        socketId: socket.id,
        userId,
        motif: refus,
      });
      socket.emit(SERVER_EVENTS.AUTH_SESSION_REVOKED, {
        code: 'session_revoked',
        message: 'Session expired — please sign in again.',
        reason: 'session_expired',
      });
      socket.disconnect(true);
      return;
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        systemLanguage: true,
        regionalLanguage: true,
        customDestinationLanguage: true,
        deviceLocale: true,
        isActive: true,
        ...ACTIVATION_SELECT,
      }
    });

    if (!user) {
      socket.emit(SERVER_EVENTS.ERROR, { message: 'User not found' });
      socket.disconnect(true);
      return;
    }

    // #3625 — un JWT valide n'atteste que de la signature, jamais de l'état du
    // compte au moment de la connexion : un compte banni/désactivé après avoir
    // émis son token gardait un accès temps réel complet jusqu'à l'expiration
    // du JWT. `disconnectRevokedSessions` coupe déjà les sockets VIVANTS au
    // moment de la désactivation (`UserManagementService.updateStatus` /
    // `.deleteUser`) — cette porte couvre le cas qu'il ne peut pas voir : une
    // reconnexion ultérieure avec le même JWT, encore valide.
    //
    // #10264 — un compte SUPPRIMÉ reçoit le même refus, plus le code qui permet
    // à l'appareil de purger les données de CE compte. La signature vient
    // d'être vérifiée : seul le porteur d'un jeton du compte l'apprend.
    if (user.isActive === false) {
      socket.emit(
        SERVER_EVENTS.ERROR,
        (await accountIsDeleted(this.prisma as unknown as DeletedAccountReader, user.id))
          ? { message: 'Account disabled', code: AUTH_ERROR_CODES.ACCOUNT_DELETED, accountId: user.id }
          : { message: 'Account disabled' },
      );
      socket.disconnect(true);
      return;
    }

    // #8238 — le délai de grâce de l'adresse est passé : un JWT encore valide
    // n'ouvre plus de canal temps réel, et la connexion mènera au code.
    if (user.createdAt instanceof Date && isActivationBlocked(user, this.now())) {
      logger.info('socket refusé — délai de grâce de l\'adresse passé', { socketId: socket.id, userId: user.id });
      socket.emit(SERVER_EVENTS.AUTH_SESSION_REVOKED, {
        code: 'session_revoked',
        message: 'Confirm your email address to continue — please sign in again.',
        reason: 'activation_required',
      });
      socket.disconnect(true);
      return;
    }

    // #9610 — la socket remet sous `auth.client` ce qu'une requête porte en
    // en-têtes ; la session nommée le retient. Détaché, ne lève jamais.
    void recordSessionClientInfo(this.prisma, {
      sessionId: decoded.sid,
      userId: user.id,
      declared: readClientSessionAuth(socket.handshake.auth),
    }).catch(() => undefined);

    const resolvedLanguages = resolveUserLanguagesOrdered(user, {
      deviceLocale: user.deviceLocale ?? undefined,
    });

    const socketUser: SocketUser = {
      id: user.id,
      socketId: socket.id,
      isAnonymous: false,
      // La langue de CADRAGE est la TÊTE du prisme ordonné calculé juste
      // au-dessus — pas une seconde lecture. `user.systemLanguage || 'en'`
      // rendait ce champ et `resolvedLanguages` divergents dès que le rang 1
      // est vide, dans le MÊME objet littéral.
      language: resolvedLanguages[0] ?? 'en',
      resolvedLanguages,
      userId: user.id
    };

    // Join every room this socket needs to receive messages in BEFORE
    // registering the user as "connected". Delivery code (MessageHandler,
    // MeeshySocketIOManager) gates the offline-delivery queue purely on
    // `connectedUsers.has(userId)`: if we registered first, a message could
    // arrive in the gap between registration and these awaited room joins
    // completing, be skipped from the offline queue (recipient looks
    // online), and never reach the room broadcast either — permanently lost.
    //
    // #20817 — ces deux rooms étaient jointes sous un `try/catch` autour de
    // `Promise.allSettled`, qui **ne rejette jamais** : l'issue d'un `join`
    // refusé était jetée, le `catch` ne pouvait pas se déclencher, son
    // `logger.error` ne sortait jamais, et la socket était inscrite sans sa
    // room d'exclusion. Le verdict se LIT désormais, room par room, et les
    // deux ont des sorts opposés — voir `join-personal-rooms.ts`.
    const personalRooms = await joinPersonalRoomsWithRetry(socket, {
      personalRoomKey: user.id,
      withFeedRoom: true,
    });
    if (personalRooms.personalRoom === 'failed') {
      // FAIL-CLOSED, et c'est le seul des deux sorts qui le soit : admettre
      // cette socket, c'est lui livrer la charge COMMUNE depuis la room du
      // post où `post:join` l'a mise (#20338, #20711), et les messages d'un
      // expéditeur bloqué par le même mécanisme (`messageNewEmission`,
      // `editedAudience`, `flooredAudience`). (La forme `ROOMS.post` ne
      // s'écrit pas ici avec sa parenthèse : le cliquet de #20430 relève ce
      // littéral sur la source BRUTE, donc une prose qui le cite demande une
      // entrée d'inventaire à un fichier qui n'adresse pas cette room.)
      //
      // POURQUOI UN REFUS ET PAS UN MARQUEUR — et c'est un arbitrage de COÛT,
      // pas une impossibilité. Un `socket.id` EST un nom de room valide
      // (Socket.IO y met chaque socket au connect), et le dépôt passe déjà des
      // socketIds à `.except()` en cinq endroits (`StatusHandler`,
      // `ConversationViewingHandler`, `MeeshySocketIOManager`) : un marqueur
      // était donc MÉCANIQUEMENT possible. Il exigerait d'apprendre la
      // soustraction aux 24 sites d'`except` du paquet, et ne couvrirait
      // toujours pas les exclusions qui ne sont pas encore écrites. Le refus
      // les ferme toutes, d'un endroit. (La première rédaction de ce
      // commentaire affirmait l'impossibilité — mesuré faux par l'audit
      // adversarial du lot : une justification fausse rend la décision
      // irrévisable pour qui vient après.)
      //
      // AUCUN ÉTAT DE CONNEXION n'est posé à ce point : on est avant
      // `_registerUser`, `markConnected`, `_attachSessionId`, la room E2EE et
      // l'annonce de présence. Une écriture précède pourtant le refus —
      // `recordSessionClientInfo`, détachée plus haut, qui range l'inventaire
      // d'appareil sur la ligne de session. Elle est idempotente et de même
      // nature qu'au rafraîchissement de jeton : on ne la défait pas, on la
      // NOMME, parce que « rien à défaire » tout court serait faux.
      //
      // Le client rouvre : une coupure décidée par le serveur réarme l'échelle
      // sur iOS et Android (`SocketDisconnectPolicy`). Deux réserves mesurées,
      // toutes deux latentes tant qu'un `join` ne peut pas échouer
      // (`join-personal-rooms.ts` § « ce que ce lot durcit ») : le web ne
      // réarme qu'au prochain retour au premier plan ou réseau (#20823, à
      // solder AVANT toute promotion en production), et les deux clients
      // natifs remettent leur plancher à zéro à la connexion qui PRÉCÈDE le
      // refus — donc une boucle à ~1 Hz, sans limiteur sur ce chemin (#20836).
      logger.error('socket refusée — room personnelle injoignable après réessais : aucune exclusion ne pourrait l\'atteindre', {
        socketId: socket.id,
        userId: user.id,
      });
      socket.emit(SERVER_EVENTS.ERROR, {
        message: 'Realtime rooms unavailable — please reconnect.',
        code: ROOMS_UNAVAILABLE,
      });
      socket.disconnect(true);
      return;
    }
    if (personalRooms.feedRoom === 'failed') {
      // ADMISE, par décision : aucune exclusion ne s'ancre sur la room de fil
      // (mesuré — les `separated` sont composés par `ROOMS.user`,
      // `separatedRooms.ts`). Son échec coûte la FRAÎCHEUR du fil social, que
      // la lecture REST sert au prochain chargement. La trace, elle, sort pour
      // de bon : c'est ce que le `catch` d'avant promettait sans pouvoir le
      // tenir.
      logger.error('room de fil injoignable après réessais — le fil social de cette socket ne se rafraîchira qu\'à la lecture', {
        socketId: socket.id,
        userId: user.id,
      });
    }

    // La cartographie SESSION → SOCKET (#4213).
    //
    // Un socket inscrit s'authentifie au JWT SEUL. `UserSession.sessionToken`
    // stocke le hash d'un jeton opaque que rien n'obligeait le client à
    // transmettre au handshake — il n'existait donc AUCUN moyen de dire quel
    // socket appartient à quelle session, et révoquer une session laissait
    // l'appareil recevoir tout le temps réel indéfiniment, un socket n'étant
    // authentifié qu'une fois, au connect, et jamais revérifié.
    //
    // On range l'IDENTIFIANT, jamais le jeton : le clair n'a aucune raison de
    // survivre à cette ligne.
    await this._attachSessionId(socket, user.id, decoded.sid);
    // #3706 — la room de l'appareil E2EE lié à CETTE session : ses seules enveloppes y arrivent.
    await joinE2EEDeviceRoom(socket, this.prisma, { userId: user.id, sessionId: decoded.sid });

    const failedRooms = await joinUserConversations(this.prisma, socket, user.id, false);
    // `undefined` ⇒ la lecture est tombée : aucune room rejointe, et aucune
    // liste à nommer. Un ensemble ne peut pas dire « toutes, dont j'ignore la
    // liste » — ce drapeau le dit, et la file le lit comme injoignable pour
    // n'importe quelle conversation.
    if (failedRooms === undefined) socketUser.allConversationRoomsUnreachable = true;
    else if (failedRooms.length > 0) socketUser.unreachableConversations = new Set(failedRooms);
    const isFirstSocket = this._registerUser(user.id, socketUser, socket);
    scheduleTokenExpiry(socket, decoded.exp);
    // #10440 — le socket n'est plus celui d'un invité : le minuteur de lien
    // d'une session invitée antérieure sur ce socket ne le coupera pas.
    this.guestLinkWatch.dispose(socket);

    this.statusService.markConnected(user.id, false);
    // Le write DB + broadcast « en ligne » n'appartiennent qu'à la transition
    // 0→1 : un appareil supplémentaire, ou une ré-auth du même socket
    // (handshake puis `authenticate` manuel), n'a rien de neuf à annoncer aux
    // contacts — chaque écriture ici part en broadcast vers chacun d'eux.
    if (isFirstSocket) {
      // Le REFUS de connexion sur session morte, derrière son drapeau (#5712).
      //
      // Il se pose ICI, avant la seule écriture d'activité du chemin : c'est
      // elle qui fait paraître présente une personne absente depuis des mois.
      // Tant que le drapeau dort, le comportement est strictement inchangé.
      //
      // Mesuré avant livraison : 53 utilisateurs avec session vivante, ZÉRO
      // connecté sans — mais sur un seul connecté à l'heure du relevé, ce qui
      // ne suffit pas pour armer. La décision d'armer appartient au porteur,
      // sur une mesure en heure pleine.
      if (requiresLiveSession()) {
        const sessionToken = extractSessionToken(socket);
        const vivante = sessionToken
          ? await this.prisma.userSession.findFirst({
              where: liveSessionFilter(user.id, hashSessionToken(sessionToken)),
              select: { id: true },
            })
          : null;

        if (!vivante) {
          logger.warn('socket refused: no live session', { userId: user.id });
          socket.disconnect(true);
          return;
        }
      }

      await this.maintenanceService.updateUserOnlineStatus(user.id, true, true);
      // « X était sur Meeshy récemment » (#8285) : APRÈS l'écriture d'activité,
      // jamais en ligne — la tâche porte son verrou de 3 h et ses erreurs.
      scheduleContactRecentlyActiveAnnouncement(this.prisma, user.id);
    }
    // #14147 — le téléphone suivi présumé éteint qui revient est « rallumé », premier socket ou non.
    noteBatteryAlive({ userId: user.id, sessionId: sessionIdOfSocket(socket) });
    // #18737 — et la socket du téléphone suivi est son signe de vie : il n'est pas injoignable.
    notePhoneSignOfLife({ userId: user.id, sessionId: sessionIdOfSocket(socket) });
    // #18738 — et l'app ouverte sur le téléphone suivi est une activité : « Tout va bien ? » attend.
    noteInactivitySignOfActivity({ userId: user.id, sessionId: sessionIdOfSocket(socket) });

    socket.emit(SERVER_EVENTS.AUTHENTICATED, {
      success: true,
      user: { id: user.id, language: socketUser.language, isAnonymous: false },
      version: process.env.APP_VERSION || '1.1.0'
    });

    // Snapshot de présence: même traitement que l'auth manuelle (l.170) et
    // anonyme (l.307). Sans ça, un utilisateur enregistré authentifié via le
    // handshake automatique ne reçoit jamais le seed initial et voit ses
    // contacts hors ligne jusqu'au premier changement d'état. Best-effort.
    if (this.emitPresenceSnapshot) {
      this.emitPresenceSnapshot(socket, user.id, false).catch(error => {
        logger.error('failed to emit presence snapshot (JWT auth)', { userId: user.id, error });
      });
    }
    this.emitViewingSnapshots?.(socket).catch(error => {
      logger.error('failed to emit viewing snapshots (JWT auth)', { userId: user.id, error });
    });
  }

  /**
   * Range `UserSession.id` sur le socket — d'abord le `sid` du JWT, VÉRIFIÉ
   * plus haut (session nommée, valide, non expirée, de cet utilisateur) ; à
   * défaut, la session du jeton transmis au handshake (audit #9608, P3 : seul
   * le jeton était lu, et un client qui ne l'envoie pas gardait son socket
   * ouvert après la révocation de sa session — `disconnectSession` filtre sur
   * cette étiquette).
   *
   * Best-effort et SILENCIEUX en cas d'absence : un client sans `sid` ni jeton
   * garde un socket sans identifiant. C'est le repli assumé de
   * `disconnectSession` — la révocation en base, elle, est déjà effective.
   *
   * La lecture est bornée à l'utilisateur AUTHENTIFIÉ : un jeton de session
   * appartenant à quelqu'un d'autre ne peut pas étiqueter ce socket, faute de
   * quoi une personne pourrait faire couper le socket d'une autre en présentant
   * un jeton qu'elle aurait intercepté.
   */
  private async _attachSessionId(socket: Socket, userId: string, verifiedSid?: string): Promise<void> {
    try {
      if (verifiedSid) {
        (socket.data as Record<string, unknown>)[SOCKET_SESSION_ID] = verifiedSid;
        return;
      }

      const sessionToken = extractSessionToken(socket);
      if (!sessionToken) return;

      const session = await this.prisma.userSession.findFirst({
        // `isValid` seul ne suffit pas : 140 sessions EXPIRÉES le portaient en
        // production (#5712). Étiqueter un socket avec une session morte ferait
        // croire à une traçabilité qui n'existe plus.
        where: liveSessionFilter(userId, hashSessionToken(sessionToken)),
        select: { id: true },
      });

      if (session) {
        (socket.data as Record<string, unknown>)[SOCKET_SESSION_ID] = session.id;
      }
    } catch (error) {
      // Une session non résolue ne doit jamais empêcher une connexion : le
      // temps réel n'est pas conditionné à la traçabilité de l'appareil.
      logger.warn('failed to attach sessionId to socket', { userId, error });
    }
  }

  private async _authenticateAnonymousUser(
    socket: Socket,
    sessionToken: string,
    language?: string
  ): Promise<void> {
    const tokenHash = hashSessionToken(sessionToken);

    // #10457 — UNE lecture de la ligne du jeton, vivante ou non, puis l'ordre
    // unique des causes (`guestAccessEnd`) : lien expiré d'abord, puis
    // participation morte (désactivée, bannie). Un jeton sans ligne garde la
    // réponse nue, rien n'est confirmé à qui ne détient rien (#10449).
    const participant = await this.prisma.participant.findFirst({
      where: { sessionTokenHash: tokenHash, type: 'anonymous' },
      select: {
        id: true,
        displayName: true,
        language: true,
        conversationId: true,
        shareLinkId: true,
        anonymousSession: true,
        isActive: true,
        bannedAt: true,
        joinedAt: true
      }
    });

    if (!participant) {
      socket.emit(SERVER_EVENTS.ERROR, { message: 'Anonymous session not found' });
      socket.disconnect(true);
      return;
    }

    // #10437 — la garde commune du lien échu, AVANT toute room : c'est cette
    // porte (et non `_joinUserConversations`) qui joint la room d'un invité, à
    // la connexion comme à chaque reconnexion. Un lien illisible lève, et
    // `handleTokenAuthentication` coupe le socket SANS code (fail-closed).
    // #10470 — et la révocation DIFFÉRÉE d'un gros lien fermé.
    const linkGate = await loadGuestShareLinkGate(this.prisma, participant);
    const linkExpiresAt = linkGate.expiresAt;
    const end = guestAccessEnd({
      linkExpiresAt,
      linkRevocationPendingAt: linkGate.revocationPendingAt,
      linkIsActive: linkGate.isActive,
      linkMissing: linkGate.missing,
      participation: participant,
      now: new Date(),
    });
    if (end === 'link-expired') {
      refuseExpiredGuestLink(socket);
      return;
    }
    if (end === 'revoked') {
      refuseRevokedGuest(socket);
      return;
    }

    const socketUser: SocketUser = {
      id: participant.id,
      socketId: socket.id,
      isAnonymous: true,
      language: language || participant.language || 'en',
      resolvedLanguages: [],
      participantId: participant.id,
      displayName: participant.displayName,
      sessionToken
    };

    // Join rooms before registering — see matching comment in
    // _authenticateJWTUser for why registration must come last.
    // The personal room MUST use ROOMS.user(...) — the same convention the JWT
    // path uses (`socket.join(ROOMS.user(user.id))`) and, critically, the only
    // room every personal-event emitter targets (`io.to(ROOMS.user(participant
    // .userId ?? participant.id))` for CONVERSATION_UNREAD_UPDATED, mentions,
    // etc.). Joining the bare `socketUser.id` room left the anonymous socket in
    // a room no emitter ever addresses, so `conversation:unread-updated` (and
    // any other personal broadcast that falls back to `participant.id`) never
    // reached anonymous participants — their unread badge stayed stale until a
    // manual REST refetch.
    //
    // #20817 — le `try/catch` d'ici attrapait bien le rejet d'un `join` SIMPLE
    // (`allSettled` n'y est pas), et inscrivait la socket quand même : la
    // trace sortait, la fuite d'`except` restait. L'admission se décide donc
    // pareil aux deux portes — la room `user:` est la clé d'exclusion d'un
    // invité comme d'un inscrit. Pas de room de fil : un invité de lien ne lit
    // aucun fil social, et le verdict le DIT (`'not-requested'`) plutôt que de
    // le faire passer pour joint.
    const guestPersonalRooms = await joinPersonalRoomsWithRetry(socket, {
      personalRoomKey: socketUser.id,
      withFeedRoom: false,
    });
    if (guestPersonalRooms.personalRoom === 'failed') {
      logger.error('socket invitée refusée — room personnelle injoignable après réessais', {
        socketId: socket.id,
        anonymousId: socketUser.id,
      });
      socket.emit(SERVER_EVENTS.ERROR, {
        message: 'Realtime rooms unavailable — please reconnect.',
        code: ROOMS_UNAVAILABLE,
      });
      socket.disconnect(true);
      return;
    }

    // Même réessai borné que la porte inscrite (`_joinUserConversations`), et
    // pour la même raison — mais l'enjeu est ici plus grand, pas plus petit.
    //
    // La porte de livraison est `connectedUsers.has(clé)`. S'inscrire n'est donc
    // pas neutre : ça DÉSARME la file hors ligne. Une socket rejetée par
    // l'adaptateur puis inscrite quand même est vue joignable par
    // `enqueueForOfflineParticipants`, qui cesse d'enfiler, alors que le
    // `io.to(ROOMS.conversation(...))` ne l'atteint pas davantage — les messages
    // ne vont nulle part, sans rejeu ultérieur.
    //
    // Un invité de lien partagé n'a qu'UNE conversation : ici, « une room
    // échouée » vaut la TOTALITÉ de sa livraison temps réel, là où un inscrit
    // qui en perd une sur trente perd une fraction. La porte qui avait le plus
    // besoin du réessai était la seule à ne pas l'avoir.
    const guestJoinFailed = await joinConversationRoomsWithRetry(socket, [participant.conversationId]);
    if (guestJoinFailed.length > 0) {
      logger.error('conversation room join failed after retries for anonymous user — no live message can reach this session', {
        anonymousId: socketUser.id,
        conversationId: participant.conversationId,
      });
    }

    // Pas de branche `undefined` ici, et ce n'est pas un oubli : la porte
    // invitée n'a AUCUNE lecture à faire tomber — son `conversationId` vient du
    // participant déjà chargé — et `joinConversationRoomsWithRetry` rend
    // toujours une liste (`Promise.allSettled` ne rejette pas).
    if (guestJoinFailed.length > 0) socketUser.unreachableConversations = new Set(guestJoinFailed);
    const isFirstSocket = this._registerUser(participant.id, socketUser, socket);
    this.guestLinkWatch.schedule(socket, participant, linkExpiresAt);

    // Même garde 0→1 que la porte inscrite — voir `_authenticateJWTUser`.
    if (isFirstSocket) {
      await this.maintenanceService.updateAnonymousOnlineStatus(socketUser.id, true, true);
    }

    socket.emit(SERVER_EVENTS.AUTHENTICATED, {
      success: true,
      user: { id: socketUser.id, language: socketUser.language, isAnonymous: true },
      version: process.env.APP_VERSION || '1.1.0'
    });

    // Snapshot de présence pour les anonymes aussi (autres participants de la conversation)
    if (this.emitPresenceSnapshot) {
      this.emitPresenceSnapshot(socket, socketUser.id, true).catch(error => {
        logger.error('failed to emit presence snapshot for anonymous', { anonymousId: socketUser.id, error });
      });
    }
    this.emitViewingSnapshots?.(socket).catch(error => {
      logger.error('failed to emit viewing snapshots for anonymous', { anonymousId: socketUser.id, error });
    });
  }

  /**
   * Rend `true` UNIQUEMENT sur la transition 0→1 du compteur de sockets — le
   * signal dont dérivent le write DB et le broadcast « en ligne ». La capture
   * du compteur et l'ajout du socket forment un bloc synchrone : la décision
   * est prise sur la map QUE ce socket vient de rejoindre, si bien qu'un
   * disconnect concurrent (qui, lui, RETIRE de la map avant de décider
   * l'offline — voir `handleDisconnection`) ne peut jamais lire un état où ce
   * socket manque. C'est cet ordre, ajout-avant-décision d'un côté et
   * retrait-avant-décision de l'autre, qui rend la course last-write-wins
   * impossible.
   */
  private _registerUser(key: string, user: SocketUser, socket: Socket): boolean {
    const existingSockets = this.userSockets.get(user.id);
    const isFirstSocket = (existingSockets?.size ?? 0) === 0;
    const wasPresent = this.foreground.isPresent(user.id);

    // #16726 — la joignabilité est un fait de SOCKET : on la RANGE sur la
    // socket, et l'entrée du compte en est DÉRIVÉE. Sans cela, ce `set`
    // écrasait les marqueurs d'un appareil malade dès qu'un second appareil
    // s'authentifiait, et l'écrasement ne se voyait qu'au départ du sain.
    recordSocketReachability(socket, {
      unreachableConversations: user.unreachableConversations,
      allConversationRoomsUnreachable: user.allConversationRoomsUnreachable,
    });
    const liveSockets = liveSocketsOf(socket, existingSockets);
    this.connectedUsers.set(key, liveSockets ? withCombinedReachability(user, [socket, ...liveSockets]) : user);
    this.socketToUser.set(socket.id, key);

    const userSocketsSet = existingSockets ?? new Set<string>();
    userSocketsSet.add(socket.id);
    this.userSockets.set(user.id, userSocketsSet);
    this.foreground.noteSocketAdded(user.id, wasPresent);

    logger.info('user authenticated', { userId: user.id, isAnonymous: user.isAnonymous });
    return isFirstSocket;
  }

  async handleDisconnection(socket: Socket): Promise<void> {
    const userIdOrToken = this.socketToUser.get(socket.id);
    if (!userIdOrToken) {
      this.foreground.forgetSocket(socket.id);
      return;
    }
    logger.debug('socket disconnected', { socketId: socket.id, userId: userIdOrToken });

    const user = this.connectedUsers.get(userIdOrToken);
    const isAnonymous = user?.isAnonymous || false;

    const wasPresent = this.foreground.isPresent(userIdOrToken);
    const socketSet = this.userSockets.get(userIdOrToken);
    if (socketSet) {
      socketSet.delete(socket.id);
    }
    this.socketToUser.delete(socket.id);
    this.foreground.noteSocketRemoved(socket.id, userIdOrToken, wasPresent);

    const remainingSockets = this.userSockets.get(userIdOrToken);
    const hasRemainingSockets = remainingSockets && remainingSockets.size > 0;

    if (hasRemainingSockets) {
      const nextSocketId = remainingSockets.values().next().value;
      const currentUser = this.connectedUsers.get(userIdOrToken);
      if (currentUser && nextSocketId) {
        // #16726 — l'entrée ne se RECOPIE pas : elle se RECALCULE sur les
        // sockets qui restent. La recopie faisait hériter au survivant les
        // marqueurs de celui qui part — dans un sens elle enfilait pour un
        // compte joignable (doublon), dans l'autre elle laissait une socket
        // ABSENTE de la room passer pour joignable : ni diffusion, ni file,
        // ni rien à rejouer.
        const base: SocketUser = { ...currentUser, socketId: nextSocketId };
        const liveSockets = liveSocketsOf(socket, remainingSockets);
        this.connectedUsers.set(userIdOrToken, liveSockets ? withCombinedReachability(base, liveSockets) : base);
      }
      return;
    }

    this.userSockets.delete(userIdOrToken);
    this.statusService.markDisconnected(userIdOrToken, isAnonymous);

    // Unregister BEFORE any await — the exact mirror of the connect path, which
    // joins the rooms before registering (see `_authenticateJWTUser`) for the
    // symmetric reason.
    //
    // This handler runs on `disconnect`, which Socket.IO emits AFTER the socket
    // has left every room (the manager says so on its own `disconnecting`
    // listener). Delivery is gated purely on `connectedUsers.has(key)`: while
    // this map still holds a socket that is already out of its rooms, an event
    // for that recipient is skipped from the offline queue (they look online)
    // AND reaches no room broadcast — lost outright, with nothing to replay on
    // reconnect. Every `await` between the room exit and this delete is that
    // window.
    //
    // The registered path was safe only by accident: it has no await before
    // here. The anonymous path has one on EVERY guest disconnect — the active
    // call-participation lookup below runs unconditionally, not just when a
    // call is in progress — and it widens exactly under load, when the Prisma
    // queue lengthens, i.e. when a burst of disconnects makes the loss most
    // likely.
    //
    // The reconnect-during-cleanup guard further down keeps its purpose: it now
    // governs the offline DB write and its broadcast alone. Deleting HERE is
    // what makes it correct rather than racy — a reconnect landing during the
    // cleanup re-registers itself afterwards, so there is no longer a delete
    // sequenced after someone else's fresher write.
    this.connectedUsers.delete(userIdOrToken);

    // CALL-RESILIENCE — call lifecycle on disconnect is owned by
    // CallEventsHandler's per-socket disconnect handler (reconnect grace for
    // answered calls, immediate leave pre-answer, shutdown guard). Leaving
    // calls here too marked answered CallSessions ended in DB while their P2P
    // media was still alive (socket blip / gateway restart on a single-device
    // user), defeating that grace window. Anonymous participants are the one
    // case that handler cannot resolve (its lookup is keyed on
    // participant.userId) and they get no reconnect grace (ADR-6) — the
    // immediate auto-leave stays for them only.
    if (isAnonymous) {
      try {
        const activeParticipations = await this.prisma.callParticipant.findMany({
          where: { ...LIVE_CALL_PARTICIPATION, participantId: userIdOrToken },
          include: {
            callSession: true
          }
        });

        if (activeParticipations.length > 0) {
          logger.debug('disconnect-cleanup: active call participations found', {
            socketId: socket.id,
            userId: userIdOrToken,
            count: activeParticipations.length,
            callIds: activeParticipations.map((p: { callSessionId: string }) => p.callSessionId)
          });
        }

        for (const participation of activeParticipations) {
          try {
            const leftSession = await this.callService.leaveCall({
              callId: participation.callSessionId,
              userId: userIdOrToken,
              participantId: participation.participantId,
              // CALL-RESILIENCE (Vague 43) — this loop only ever runs on socket
              // `disconnect` (see the comment above), never a deliberate
              // call:leave/call:end. Mirrors CallEventsHandler
              // .leaveParticipationAndBroadcast's identical Vague 42 fix: without
              // this hint, leaveCall() defaults to endReason 'completed',
              // misrecording an involuntary drop as a normal hangup.
              endReasonHint: CallEndReason.connectionLost
            });
            // CALL-RESILIENCE (Vague 44) — leaveCall alone never told the other
            // party the guest left: this loop is the only cleanup path for
            // anonymous participants (CallEventsHandler's own disconnect flow
            // is keyed on participant.userId, always null here), and it never
            // broadcast PARTICIPANT_LEFT/call:ended, leaving the other side's
            // UI "in call" until CallCleanupService's ~120s GC.
            await this.broadcastCallParticipantLeft?.({
              leftSession,
              participation: participation as unknown as DisconnectParticipation,
              userId: userIdOrToken
            });
          } catch (error) {
            // Vague 182 (#4202/Vague 181 follow-up) — leaveCall() throws
            // CallAlreadyEndedError when this leave lost the race to a
            // concurrent terminal write, not when it genuinely failed: the
            // call is already correctly closed by whichever path won, which
            // already ran the full call:ended broadcast/summary/missed-call
            // fanout. Absorb it as the idempotent no-op it is instead of
            // falling into the generic force-cleanup fallback below, which
            // would force-end an already-ended call a second time.
            if (error instanceof CallAlreadyEndedError) {
              await this.absorbAlreadyEndedCallLeave?.({ callId: participation.callSessionId, error })
                .catch((absorbError) => {
                  logger.error('absorb-already-ended-leave failed on disconnect', {
                    callId: participation.callSessionId,
                    error: absorbError
                  });
                });
              continue;
            }

            logger.error('error auto-leaving call on disconnect', { callId: participation.callSessionId, error });
            // Parity with the registered-user path: a rejected leaveCall used
            // to leave this participation open until the ~120s GC. The
            // fallback itself never rejects, but a missing/failing injection
            // must not abort the loop over the remaining participations.
            try {
              await this.forceCleanupCallParticipant?.({
                participation: participation as unknown as DisconnectParticipation,
                userId: userIdOrToken,
                leaveError: error
              });
            } catch (forceError) {
              logger.error('force cleanup failed after leaveCall error on disconnect', {
                callId: participation.callSessionId,
                error: forceError
              });
            }
          }
        }
      } catch (error) {
        logger.error('error checking/leaving active calls on disconnect', { userId: userIdOrToken, error });
      }
    }

    // Guard: a new socket may have reconnected while async cleanup (the
    // anonymous call-participation lookup above awaits Prisma) was in
    // progress. That reconnect's own auth flow already broadcast the correct
    // isOnline:true and repopulated userSockets/connectedUsers — broadcasting
    // isOnline:false below would be a stale last-write-wins clobber of both
    // the room presence event and the DB flag. Bail out entirely in that case.
    //
    // Governs the offline write and its broadcast ONLY: the registry delete now
    // happens above, before the cleanup, so a reconnect that lands here has
    // already re-registered itself and there is nothing left to un-do.
    const stillHasSockets = (this.userSockets.get(userIdOrToken)?.size ?? 0) > 0;
    if (stillHasSockets) {
      return;
    }

    try {
      if (isAnonymous) {
        await this.maintenanceService.updateAnonymousOnlineStatus(userIdOrToken, false, true);
      } else {
        await this.maintenanceService.updateUserOnlineStatus(userIdOrToken, false, true);
      }
    } catch (error) {
      logger.error('error updating offline status on disconnect', { userId: userIdOrToken, error });
    }
  }

  async handleHeartbeat(socket: Socket, data?: { clientTime?: number }): Promise<void> {
    const userIdOrToken = this.socketToUser.get(socket.id);
    if (!userIdOrToken) return;

    const serverTime = new Date().toISOString();
    const latencyHintMs = data?.clientTime !== undefined
      ? Date.now() - data.clientTime
      : undefined;

    // Emit ACK before the async DB write so clients get RTT data immediately
    socket.emit(SERVER_EVENTS.HEARTBEAT_ACK, { serverTime, latencyHintMs });

    try {
      const user = this.connectedUsers.get(userIdOrToken);
      if (!user || this.foreground.isHidden(socket.id)) return;

      // Throttled 60s inside StatusService — a passive-connected socket keeps
      // lastActiveAt fresh (at most one DB write per minute) so it stays
      // 'online' under the 5min anti-stale guard of the 1/3/5 presence rule.
      // No per-beat unthrottled Prisma write here.
      this.statusService.noteHeartbeat(userIdOrToken, user.isAnonymous);
    } catch (error) {
      logger.debug('heartbeat presence refresh failed (best-effort)', { userId: userIdOrToken, error });
    }
  }

  // Engine-level pong (Socket.IO ping/pong, every ~25s on EVERY client
  // platform — `pingInterval: 25000`). C'est le SEUL chemin de rafraichissement
  // de presence sur lequel on puisse compter pour TOUS les clients, le WEB
  // compris : sans lui, un connecte-passif tomberait au-dela de la garde
  // anti-stale de 5 min de la regle de presence 1/3/5 — affiche hors ligne
  // alors que sa socket est vivante.
  // Throttled 60s inside StatusService: at most one DB write + broadcast/min.
  //
  // `CLIENT_EVENTS.HEARTBEAT` ci-dessus a DEUX emetteurs, pas un (#20791) :
  // `MessageSocketManager.swift` (`safeEmit("heartbeat", ["clientTime": …])`,
  // 30s) et `SocketManager.kt` (`socket.emit(EVENT_HEARTBEAT, …)`, avec son
  // ecoute de `heartbeat:ack`). Les deux passent `clientTime`, donc les deux
  // obtiennent le RTT rendu dans l'ack. Ce commentaire affirmait le contraire
  // — « Android n'a jamais emis de heartbeat applicatif » et « ne subsiste que
  // pour iOS » — et c'etait MESURE FAUX : un balayage du contrat montant l'a
  // releve en inventoriant `heartbeat` comme un canal sans emetteur, ce qu'il
  // n'est pas. Le web, lui, en emettait un a 90s, NU : aucun `latencyHintMs`
  // calculable, aucun ecouteur pour l'ack, et un `noteHeartbeat` que ce pong-ci
  // avait deja appele 3,6x plus souvent. Il a ete retire (cycle 78) ; la
  // presence web ne tient plus qu'ici — ce qui reste vrai, et c'est la seule
  // moitie de la phrase d'origine qui l'etait.
  handleEnginePong(socket: Socket): void {
    const userIdOrToken = this.socketToUser.get(socket.id);
    if (!userIdOrToken) return;

    const user = this.connectedUsers.get(userIdOrToken);
    // Une socket CACHÉE (#10575) ne prouve pas qu'on est là : son pong ne rafraîchit rien.
    if (!user || this.foreground.isHidden(socket.id)) return;

    try {
      this.statusService.noteHeartbeat(userIdOrToken, user.isAnonymous);
    } catch (error) {
      logger.debug('engine pong presence refresh failed (best-effort)', { userId: userIdOrToken, error });
    }
  }

  /**
   * Joins the socket to each conversation room, retrying only the rooms whose
   * join rejected (transient adapter hiccup). Returns the conversation ids that
   * remained un-joined after all retries were exhausted.
   *
   * A failed-and-un-retried join is silent message loss: the delivery gate
   * (`connectedUsers.has(userId)`) treats the recipient as online and skips the
   * offline queue, yet the missed room means the live `message:new` never
   * arrives either. Retrying closes the common transient case.
   *
   * Sert les DEUX portes d'authentification — l'inscrite sur toutes ses
   * conversations, l'invitée de lien partagé sur son unique room. La porte
   * invitée a longtemps appelé un `socket.join` nu : la garde de parité de
   * `AuthHandler.test.ts` compare désormais le nombre de tentatives des deux
   * portes, pour qu'un réessai ajouté d'un seul côté ne puisse plus tenir.
   */
}
