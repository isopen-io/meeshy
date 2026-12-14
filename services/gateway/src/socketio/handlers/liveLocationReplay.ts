import type { MeeshyIOServer as SocketIOServer } from '../typed-socket';
import { SERVER_EVENTS, ROOMS } from '@meeshy/shared/types/socketio-events';
import type { LocationLiveStartedEventData } from '@meeshy/shared/types/socketio-events';
import { withDevice } from '../../validation/live-device-state';
import type { SocketUser } from '../utils/socket-helpers';
import type { ServerEmitSocket } from '../serverEmit';
import { getConnectedUser } from '../utils/socket-helpers';
import { enhancedLogger } from '../../utils/logger-enhanced';
import {
  clusterLiveLocationsOf,
  toWireSession,
  type LiveLocationSessionSource,
  type LiveLocationWireSession,
} from '../liveLocationDeviceRegistry';

const logger = enhancedLogger.child({ module: 'LocationHandler' });

/**
 * LE RATTRAPAGE DES PARTAGES EN DIRECT — ce qu'un pair apprend en ARRIVANT.
 *
 * Extraite de `LocationHandler` par le budget de taille, et pas arbitrairement :
 * le handler garde les VERBES de socket et la vie des sessions (comme il a
 * gardé ceux du blocage en sortant `LiveLocationBlockCut`), celle-ci porte la
 * seule question qui ne vient d'aucun verbe — « quelqu'un entre, que doit-il
 * savoir ? ». C'est aussi la seule unité du handler qui LIT la grappe.
 *
 * Son registre de sessions est reçu en LECTURE SEULE : elle ne décide d'aucune
 * fin de vie, et c'est ce qui rend l'extraction sûre.
 */

/**
 * Ce que le rattrapage exige d'une socket : son id, ses rooms, et de quoi lui
 * parler.
 *
 * **La porte d'émission est DÉRIVÉE du contrat** (`ServerEmitSocket`, lui-même
 * dérivé de `ServerToClientEvents`), jamais redéclarée en
 * `emit(event: string, data: unknown)`. Le premier jet de cette extraction
 * l'avait écrite à la main — la méthode était typée AVANT, par le `Socket` de
 * socket.io que le handler passait, et c'est l'extraction qui l'a relâchée. Le
 * cliquet des portes (`server-emit-door-sweep`) l'a refusée, et il avait raison
 * sur le fond : une porte CONTOURNÉE est une régression distincte d'une porte
 * relâchée, et celle d'un lot qui déménage du code est la plus facile à écrire
 * de bonne foi.
 */
export type ReplaySocket = ServerEmitSocket & {
  readonly id: string;
  readonly rooms: ReadonlySet<string>;
};

/**
 * Le partage tel que le handler le tient — ce que le rattrapage en LIT, et rien
 * de plus. C'est la source de la projection, déclarée par le registre : les
 * deux lectures du miroir parlent du même objet par construction.
 */
export type ReplaySession = LiveLocationSessionSource;

export type LiveLocationReplayDeps<S extends ReplaySession> = {
  readonly io: SocketIOServer;
  readonly socketToUser: Map<string, string>;
  readonly connectedUsers: Map<string, SocketUser>;
  /** Le registre du handler, en LECTURE SEULE : aucune fin de vie ne se décide ici. */
  readonly sessions: ReadonlyMap<string, S>;
  readonly now: () => Date;
  /**
   * L'ensemble bidirectionnel du blocage de l'ARRIVANT — `null` quand la
   * lecture n'a rien prouvé, et le rattrapage est alors FAIL-CLOSED.
   */
  readonly blockRelatedOf: (context: { userId: string; isAnonymous: boolean }) => Promise<ReadonlySet<string> | null>;
};

export class LiveLocationReplay<S extends ReplaySession> {
  constructor(private readonly deps: LiveLocationReplayDeps<S>) {}

  /**
   * Rejoue les partages en cours au socket qui entre dans la conversation.
   *
   * Le seul rattrapage possible : `location:live-started` n'existe pas en
   * version « snapshot », et les clients savent déjà le traiter. La position
   * servie est la DERNIÈRE connue, pas celle du départ.
   *
   * Le partageur ne se reçoit jamais lui-même : les clients lisent tout
   * `LOCATION_LIVE_*` comme l'état d'un pair DISTANT, un self-echo le ferait
   * apparaître comme partageur distant sur sa propre carte (même raison que
   * `socket.to` plutôt que `io.to` dans les trois diffusions).
   *
   * ─── LE BLOCAGE SE LIT DU CÔTÉ DE L'ARRIVANT (#16745) ──────────────────────
   *
   * C'était la pire des cinq portes : sa seule exclusion était
   * `session.userId === joiner.realUserId`, si bien qu'un pair bloqué qui
   * OUVRAIT le fil recevait la dernière position connue du partageur sans avoir
   * rien demandé.
   *
   * La question est par PAIRE, et l'ensemble bidirectionnel de l'ARRIVANT y
   * répond pour TOUS les partageurs d'un coup — une lecture par jonction, jamais
   * une par session, et l'ensemble retenu côté partageur n'y suffirait pas (il
   * peut avoir jusqu'à une minute, cf. `BLOCK_SET_REFRESH_MS`, alors qu'une
   * jonction n'est pas un chemin chaud).
   *
   * FAIL-CLOSED : sans ensemble prouvé, aucun rattrapage. Un rejeu perdu se
   * rattrape au `live-update` suivant ; une position servie à un pair bloqué ne
   * se retire pas. C'est aussi ce que le site d'appel accepte déjà — « un rejeu
   * perdu ne doit de toute façon jamais faire échouer une jonction ».
   */
  async replayTo(socket: ReplaySocket, conversationId: string): Promise<void> {
    const userIdOrToken = this.deps.socketToUser.get(socket.id);
    if (!userIdOrToken) return;
    const joiner = getConnectedUser(userIdOrToken, this.deps.connectedUsers);
    if (!joiner) return;

    const now = this.deps.now();
    const live = await this._liveSessionsOf(conversationId, joiner.realUserId, now);
    // La lecture de BLOCAGE n'a lieu que s'il y a quelque chose à rejouer : une
    // jonction dans un fil sans partage en cours — le cas de l'immense majorité
    // — ne coûte pas une requête de base de plus.
    if (live.length === 0) return;

    const hidden = await this.deps.blockRelatedOf({
      userId: joiner.realUserId,
      isAnonymous: joiner.user.isAnonymous,
    });
    if (hidden === null) return;

    // L'APPARTENANCE SE REVÉRIFIE APRÈS LES `await` (#16745, et ils sont DEUX
    // depuis #23600). Avant #16745 cette unité était synchrone : il n'y avait
    // aucune fenêtre entre le contrôle d'appartenance du site d'appel et
    // l'émission. La lecture de blocage en a ouvert une ; la lecture de GRAPPE
    // l'ÉLARGIT, et jusqu'à `LIVE_LOCATION_READ_DEADLINE_MS` quand l'adaptateur
    // tarde. Le contrôle ci-dessous est donc plus nécessaire qu'avant, pas
    // moins — et il est placé après les deux, jamais entre elles.
    //
    // `socket.emit` vise le SOCKET, pas la room — donc une
    // éviction concurrente (bannissement, retrait par un modérateur, départ)
    // ne le retiendrait pas, et l'ex-membre recevrait la dernière position d'un
    // tiers dans un fil dont il vient d'être exclu.
    //
    // La room EST l'autorisation mise en cache de ce chemin (#5947), et
    // `endConversationMembership` en évince le partant : la relire est le
    // contrôle le moins cher qui couvre les quatre chemins de sortie, sans une
    // requête de plus.
    if (!socket.rooms.has(ROOMS.conversation(conversationId))) return;

    for (const session of live) {
      if (hidden.has(session.userId)) continue;

      const eventData: LocationLiveStartedEventData = {
        conversationId: session.conversationId,
        userId: session.userId,
        username: session.username,
        latitude: session.latitude,
        longitude: session.longitude,
        durationMinutes: session.durationMinutes,
        expiresAt: new Date(session.expiresAtMs),
        startedAt: new Date(session.startedAtMs),
        ...withDevice(session.device),
      };
      socket.emit(SERVER_EVENTS.LOCATION_LIVE_STARTED, eventData);
    }
  }

  /**
   * LES PARTAGES VIVANTS D'UN FIL, SUR LA GRAPPE (#23600).
   *
   * **UNION du savoir local et de la lecture prouvée, jamais substitution** —
   * la forme de son jumeau du regard, et pour la même propriété : la lecture de
   * grappe inclut déjà les sockets de ce nœud, donc l'union est d'ordinaire
   * égale à la lecture seule ; ce qu'elle garde est que **la dégradation est
   * MONOTONE**. Un `unproven` rend exactement la liste d'avant le lot, jamais
   * moins — ce lot ne peut donc rien retirer de ce qui marchait.
   *
   * ─── L'ARBITRAGE D'`unproven`, INSTRUIT ICI ET NON HÉRITÉ ─────────────────
   *
   * Le suivi qui a ouvert ce lot posait une condition : ne pas emprunter
   * l'arbitrage de #23598 sans instruire le sien, parce que « un partage de
   * position non rejoué n'a pas de pouls qui le rattrape dans les deux
   * secondes ». La condition était juste à poser et **l'inquiétude se mesure
   * fausse**, pour une raison qui n'appartient qu'à ce chemin :
   *
   * | ce qu'un doute peut produire | la frappe (#23598) | le regard (#23599) | ici |
   * |---|---|---|---|
   * | taire | pastille fantôme, périmée en 15 s | point allumé pour toujours | — |
   * | rétracter | pastille perdue | point perdu, rendu en 2 s | — |
   * | servir moins | — | — | l'OMISSION d'avant le lot |
   *
   * La troisième colonne n'a qu'UNE ligne, et c'est ce qui la rend facile : **ce
   * rattrapage n'ÉMET rien de négatif.** Il n'allume des épingles, il n'en
   * retire aucune, et chaque candidate passe ensuite le filtre de blocage
   * individuellement. Un doute ne peut donc produire ni une épingle fantôme ni
   * une rétractation à tort — seulement la liste d'avant. Il n'y a pas deux
   * branches à arbitrer.
   *
   * Et le rattrapage perdu N'EST PAS sans recours, contrairement à ce que le
   * suivi craignait : l'en-tête de `replayLiveLocationsTo` l'écrit déjà pour
   * son fail-closed de blocage — « un rejeu perdu se rattrape au `live-update`
   * suivant », celui-ci partant à la room ENTIÈRE, donc à l'arrivant.
   *
   * ─── CE QUE LA LECTURE COÛTE, MESURÉ DANS L'ADAPTATEUR ───────────────────
   *
   * Elle remplace un filtre de carte GRATUIT, et sur un chemin que chaque
   * `conversation:join` emprunte : le coût se dit, il ne se suppose pas.
   * `@socket.io/redis-adapter@8.3.0` sort de `fetchSockets` par
   * `const numSub = await this.serverCount(); if (numSub <= 1) return
   * localSockets;` — **à N = 1, la topologie déployée, le prix est un seul
   * `PUBSUB NUMSUB` et AUCUNE charge utile de grappe.** À N ≥ 2 la réponse
   * porte les sacs des sockets de la room, qui dans le salon global est vaste
   * (#21124) ; c'est le prix que `clusterViewersOf` paie déjà à chaque ouverture
   * d'écran, et c'est précisément la topologie où le défaut existe.
   *
   * L'early-out de la carte ne pouvait pas être gardé : c'est lui, justement,
   * qui faisait manquer les partages des autres nœuds. Ce qui survit de son
   * intention est l'autre early-out, celui de la lecture de BASE.
   */
  private async _liveSessionsOf(
    conversationId: string,
    joinerUserId: string,
    now: Date,
  ): Promise<readonly LiveLocationWireSession[]> {
    const live = new Map<string, LiveLocationWireSession>();
    const admit = (session: LiveLocationWireSession): void => {
      if (session.conversationId !== conversationId) return;
      if (session.userId === joinerUserId) return;
      if (now.getTime() >= session.expiresAtMs) return;
      // Le PREMIER gagne, et le local est posé d'abord : la carte de ce nœud
      // porte la dernière position connue de SES partages, et la lecture de
      // grappe rend aussi ses propres sockets — sans cette clé, un partage
      // local serait rejoué deux fois.
      if (live.has(session.userId)) return;
      live.set(session.userId, session);
    };

    for (const session of this.deps.sessions.values()) admit(toWireSession(session));

    const cluster = await clusterLiveLocationsOf({
      io: this.deps.io,
      conversationId,
      // `enhancedLogger` rend `{}` pour un `Error` : le message se passe à PLAT,
      // sinon le journal ne dit pas pourquoi une épingle n'est pas apparue.
      onError: error => logger.warn('live location cluster read failed', { conversationId, cause: String(error) }),
      onDeadline: () => logger.warn('live location cluster read timed out', { conversationId }),
    });
    if (cluster.kind === 'sessions') cluster.sessions.forEach(admit);

    return [...live.values()];
  }
}
