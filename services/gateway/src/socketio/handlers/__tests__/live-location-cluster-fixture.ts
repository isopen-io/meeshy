import { ROOMS } from '@meeshy/shared/types/socketio-events';
import { ALIVE_SOCKET_FIELDS, DEAD_SOCKET_FIELDS } from './location-local-sockets';

/**
 * LE MONDE DE GRAPPE DU HARNAIS DES PARTAGES DE POSITION (#23600).
 *
 * Deux nœuds, une seule population de sockets — c'est exactement ce que
 * l'adaptateur Redis rend, et c'est ce qui rend un témoin inter-nœuds possible
 * sans deux processus.
 *
 * ─── IL SÉRIALISE LES SOCKETS DISTANTES, ET SON AÎNÉ NE LE FAISAIT PAS ──────
 *
 * `makeViewingCluster` (#23599) rend les mêmes objets à tous les nœuds. C'est
 * sans conséquence là-bas — le registre du regard est un tableau de chaînes, et
 * `JSON.stringify` n'y touche pas — mais c'est une fidélité qu'on ne peut pas
 * emprunter ici : **le registre des partages porte des nombres de temps
 * PRÉCISÉMENT parce qu'une `Date` ne survit pas au transport.** Un double qui
 * ne sérialise rien ne peut pas faire tomber ce choix, donc il attesterait un
 * tableau d'épochs sans jamais prouver qu'il était nécessaire.
 *
 * Ce double reproduit donc la réponse `FETCH_SOCKETS` de l'adaptateur telle
 * qu'elle est écrite — `JSON.stringify({ id, handshake, rooms: [...rooms],
 * data })` — pour les sockets des AUTRES nœuds, et rend les sockets LOCALES
 * telles quelles. C'est la propriété qui compte : le nœud qui écrit ne voit
 * jamais le piège, seul son voisin le voit.
 *
 * > **Un double de grappe qui ne sérialise pas est un double de MONO-NŒUD avec
 * > deux cartes.** Il prouve la séparation des registres, jamais celle du
 * > transport.
 *
 * ─── LE CANAL ENTRE NŒUDS (#23711) ───────────────────────────────────────────
 *
 * `serverSideEmit` est le second transport de la grappe, et il a les mêmes deux
 * propriétés MESURÉES dans l'adaptateur (`@socket.io/redis-adapter@8.3.0`,
 * `dist/index.js`) :
 *
 * 1. il publie `JSON.stringify({ uid, type, data: packet })` — la charge
 *    traverse donc `JSON.parse`, comme les sacs de sockets ;
 * 2. **il n'ÉCHO PAS à l'émetteur** : `if (request.uid === this.uid) return`.
 *    C'est la propriété sur laquelle repose l'absence de boucle — un nœud qui
 *    recevrait son propre ordre le réappliquerait, et un relais placé sur
 *    l'effet plutôt qu'au-dessus le rediffuserait indéfiniment.
 *
 * Le double les reproduit toutes deux, parce qu'aucune des deux n'est dans
 * notre code.
 */
/** Ce qu'une socket DIFFUSE à une room, avec les rooms qu'elle en EXCLUT (#23722). */
export type ClusterLocationBroadcast = {
  readonly room: string;
  readonly except: readonly string[];
  readonly event: string;
  readonly data: unknown;
};

export type ClusterLocationSocket = {
  /** #23885 — la socket DÉCLARE si elle est encore là ; `close` la retourne. */
  connected: boolean;
  readonly id: string;
  readonly rooms: Set<string>;
  data: Record<string, unknown>;
  emit(event: string, data: unknown): void;
  /**
   * `socket.to(room).except(rooms)` — le FILTRE D'ANNONCE, ajouté par #23722.
   *
   * Les deux événements qui RÉVÈLENT une coordonnée (`started`, `updated`) ne
   * partent pas par `io.to` mais par `socket.to(...).except(...)`
   * (`liveLocationAudienceFrom`), et l'exclusion EST ce que `blockRelated`
   * décide. Sans ce membre, la diffusion jetait et le verbe l'attrapait dans le
   * `try/catch` qui protège son ACK : **la suite ne voyait donc jamais
   * l'audience**, et aucun témoin de ce fixture ne pouvait dire qui est exclu.
   *
   * > C'est la forme #22029 à l'envers : un double INCOMPLET ne cachait pas ici
   * > un défaut de valeur, il rendait une PROPRIÉTÉ entière inobservable — et
   * > sous un `catch` qui journalise, l'absence ne rougit pas.
   */
  to(room: string): { except(rooms: readonly string[]): { emit(event: string, data: unknown): void }; emit(event: string, data: unknown): void };
};

export type LocationClusterNode = {
  readonly io: unknown;
  readonly emissions: Array<{ room: string; event: string; data: unknown }>;
};

export function makeLiveLocationCluster() {
  const sockets = new Map<string, { socket: ClusterLocationSocket; nodeId: string; direct: Array<{ event: string; data: unknown }>; broadcasts: ClusterLocationBroadcast[] }>();
  /** Les écoutes inter-nœuds, par nœud : l'émetteur ne se sert jamais lui-même. */
  const interServerListeners = new Map<string, Map<string, Array<(payload: unknown) => void>>>();
  /**
   * LA PROFONDEUR D'IMBRICATION du canal, bornée parce qu'une BOUCLE y est
   * sinon un PEND et non un rouge.
   *
   * Mesuré en mutant #23711 : un relais placé dans un EFFET au lieu
   * d'au-DESSUS fait se renvoyer la balle à deux nœuds sans borne, et la suite
   * ne rougit pas — elle ne rend jamais, et jest ne peut pas l'interrompre
   * puisque la boucle est SYNCHRONE. Un harnais qui pend se lit comme une
   * panne d'infrastructure ; celui-ci nomme ce qu'il voit.
   */
  let interServerDepth = 0;
  const INTER_SERVER_MAX_DEPTH = 8;
  /**
   * LE NOMBRE TOTAL d'ordres mis sur le canal, et son plafond — parce que la
   * borne de PROFONDEUR ci-dessus ne voit qu'une boucle SYNCHRONE (#23722).
   *
   * `interServerDepth` s'incrémente autour de la distribution synchrone et
   * retombe à zéro dès qu'elle rend la main. Un relais placé dans la QUEUE
   * ASYNCHRONE d'un effet — la forme qu'introduit la première coupure, dont
   * le retrait d'épingle est un `await` — n'est donc JAMAIS imbriqué : chaque
   * aller-retour est un microtask propre, la profondeur vaut 1 à chaque hop, et
   * les deux nœuds se renvoient la balle **sans fin et sans jamais atteindre la
   * borne**.
   *
   * Mesuré en mutant #23722 : la suite ne rougit pas et ne rend pas non plus —
   * elle PEND, et jest la tue par son délai global, ce qui se lit comme une
   * panne d'infrastructure. C'est exactement le symptôme que la borne de
   * profondeur avait été posée pour supprimer, reparu par la porte que l'arrivée
   * d'un effet asynchrone a ouverte.
   *
   * > **Une garde de boucle doit borner ce que la boucle CONSOMME, pas la forme
   * > qu'elle prend.** La profondeur est une propriété de la PILE ; un
   * > ping-pong asynchrone n'en a pas. Le compte cumulé, lui, monte quelle que
   * > soit la forme.
   *
   * Le plafond est très au-dessus de l'usage légitime : les suites de cette
   * famille mettent une poignée d'ordres sur le fil, jamais des dizaines.
   */
  let interServerTotal = 0;
  const INTER_SERVER_MAX_TOTAL = 64;
  /**
   * Les boucles VUES, pour qu'un témoin les lise.
   *
   * La borne ci-dessous JETTE, ce qui arrête l'emballement — mais l'erreur
   * remonte dans `interServer.serverSideEmit`, donc dans le `try/catch` de
   * `relayLiveLocationStop`, dont le `onError` de production est un
   * `logger.debug`. **Le harnais nommait donc la boucle à un journal, jamais à
   * jest** : mesuré en mutant le lot, un relais posé dans `expireMember`
   * mettait 170 ordres sur le canal avec 11 témoins VERTS.
   *
   * > Une garde de harnais qui s'exprime par un `throw` ne vaut que si personne
   * > entre elle et le témoin ne l'attrape — et le code de production qu'on
   * > éprouve est, par construction, entre les deux.
   */
  const interServerLoops: string[] = [];

  /**
   * La socket d'un AUTRE nœud, telle que l'appelant la REÇOIT.
   *
   * ─── CE QUI TRAVERSE JSON, ET CE QUE L'ADAPTATEUR RESTAURE ────────────────
   *
   * Deux étapes, et le double doit les rendre toutes les deux. L'adaptateur
   * sérialise `{ id, handshake, rooms: [...rooms], data }` et le publie — c'est
   * l'étape qui DÉGRADE, et c'est elle qui fait tomber le choix des épochs
   * (#23600) puisqu'une `Date` n'y survit pas. Mais il ENVELOPPE ensuite la
   * réponse dans `RemoteSocket`, qui restaure deux membres (mesuré sur
   * `socket.io@4.8.4`, `dist/broadcast-operator.js:384` — `this.rooms = new
   * Set(details.rooms)`, plus un `emit` qui délivre à la vraie socket).
   *
   * **Le double ne rendait que la première étape**, et la conséquence n'était
   * pas une valeur fausse : `rooms` arrivait en TABLEAU, donc tout code de
   * production qui fait `remoteSocket.rooms.has(room)` — l'idiome du dépôt pour
   * « cette socket est-elle dans le fil ? », et la garde d'autorisation de
   * `_retractPinFrom` — JETAIT sous ce double, et `emit` n'existait pas du tout.
   * Les deux sont rattrapés en amont par un `Promise.allSettled` qui journalise,
   * si bien que **la propriété ne rougissait pas : elle devenait inobservable**
   * (#23722).
   *
   * > Un double peut être fidèle à ce que le TRANSPORT dégrade et infidèle à ce
   * > que la LIBRAIRIE restaure par-dessus. La question à lui poser n'est pas
   * > « que met-on sur le fil ? » mais **« que reçoit l'APPELANT ? »** — et
   * > entre les deux il y a une classe, dont le double ne porte que le nom.
   */
  const serialized = (entry: { socket: ClusterLocationSocket; direct: Array<{ event: string; data: unknown }> }) => {
    const onTheWire = JSON.parse(
      JSON.stringify({ id: entry.socket.id, rooms: [...entry.socket.rooms], data: entry.socket.data }),
    ) as { id: string; rooms: string[]; data: Record<string, unknown> };
    return {
      id: onTheWire.id,
      data: onTheWire.data,
      rooms: new Set(onTheWire.rooms),
      emit: (event: string, data: unknown) => entry.direct.push({ event, data }),
    };
  };

  const node = (nodeId: string): LocationClusterNode => {
    const emissions: Array<{ room: string; event: string; data: unknown }> = [];
    const io = {
      to: (room: string) => ({
        emit: (event: string, data: unknown) => emissions.push({ room, event, data }),
      }),
      in: (room: string) => ({
        fetchSockets: async () =>
          [...sockets.values()]
            .filter(entry => entry.socket.rooms.has(room))
            .map(entry => (entry.nodeId === nodeId ? entry.socket : serialized(entry))),
      }),
      // Le namespace LOCAL : ce nœud ne connaît que SES sockets, et c'est ce
      // qui fait qu'un miroir ne s'écrit que là où le partage est hébergé.
      sockets: {
        sockets: new Map<string, unknown>(),
      },
      serverSideEmit: (event: string, payload: unknown) => {
        interServerTotal += 1;
        if (interServerTotal > INTER_SERVER_MAX_TOTAL) {
          const loop = `le canal inter-nœuds BOUCLE sur « ${event} » : plus de ${INTER_SERVER_MAX_TOTAL} ordres au total — un effet ASYNCHRONE a relayé hors du verrou`;
          interServerLoops.push(loop);
          throw new Error(loop);
        }
        if (interServerDepth >= INTER_SERVER_MAX_DEPTH) {
          const loop = `le canal inter-nœuds BOUCLE sur « ${event} » : ${INTER_SERVER_MAX_DEPTH} ordres imbriqués — un ordre a engendré un ordre`;
          interServerLoops.push(loop);
          // Le `throw` arrête l'emballement ; c'est `interServerLoops` que le
          // témoin lit, parce que celui-ci sera attrapé en chemin.
          throw new Error(loop);
        }
        // La charge TRAVERSE `JSON.stringify` (mesuré dans l'adaptateur), et
        // elle ne revient PAS à l'émetteur.
        const onTheWire: unknown = JSON.parse(JSON.stringify(payload));
        interServerDepth += 1;
        try {
          [...interServerListeners]
            .filter(([otherNodeId]) => otherNodeId !== nodeId)
            .flatMap(([, events]) => events.get(event) ?? [])
            .forEach(listener => listener(onTheWire));
        } finally {
          interServerDepth -= 1;
        }
      },
      on: (event: string, listener: (payload: unknown) => void) => {
        const events = interServerListeners.get(nodeId) ?? new Map<string, Array<(payload: unknown) => void>>();
        events.set(event, [...(events.get(event) ?? []), listener]);
        interServerListeners.set(nodeId, events);
      },
      off: (event: string, listener: (payload: unknown) => void) => {
        const events = interServerListeners.get(nodeId);
        if (!events) return;
        events.set(event, (events.get(event) ?? []).filter(registered => registered !== listener));
      },
    };
    return { io, emissions };
  };

  const nodes = new Map<string, LocationClusterNode>();
  const addNode = (nodeId: string): LocationClusterNode => {
    const created = node(nodeId);
    nodes.set(nodeId, created);
    return created;
  };

  /** Une socket OUVERTE sur un nœud donné, dans les rooms données. */
  const open = (input: {
    readonly nodeId: string;
    readonly socketId: string;
    readonly userId: string;
    readonly conversationIds?: readonly string[];
  }) => {
    const direct: Array<{ event: string; data: unknown }> = [];
    const broadcasts: ClusterLocationBroadcast[] = [];
    const socket: ClusterLocationSocket = {
      // #23885 — une socket de la grappe est VIVANTE tant que `close` ne l'a
      // pas ramassée : le démarrage d'un partage l'exige, fail-closed.
      ...ALIVE_SOCKET_FIELDS,
      id: input.socketId,
      rooms: new Set([
        input.socketId,
        ROOMS.user(input.userId),
        ...(input.conversationIds ?? []).map(id => ROOMS.conversation(id)),
      ]),
      data: {},
      emit: (event: string, data: unknown) => direct.push({ event, data }),
      to: (room: string) => ({
        except: (rooms: readonly string[]) => ({
          emit: (event: string, data: unknown) => broadcasts.push({ room, except: [...rooms], event, data }),
        }),
        emit: (event: string, data: unknown) => broadcasts.push({ room, except: [], event, data }),
      }),
    };
    sockets.set(input.socketId, { socket, nodeId: input.nodeId, direct, broadcasts });
    const host = nodes.get(input.nodeId);
    if (host) (host.io as { sockets: { sockets: Map<string, unknown> } }).sockets.sockets.set(input.socketId, socket);
    return { socket, direct, broadcasts };
  };

  /** La socket a QUITTÉ la grappe : l'adaptateur ne la rend plus. */
  const close = (socketId: string) => {
    const entry = sockets.get(socketId);
    sockets.delete(socketId);
    if (!entry) return;
    // La socket ne se contente pas de disparaître de l'adaptateur : elle le DIT
    // (#23885). Sans ce champ, un verbe encore en vol la croirait vivante — et
    // c'est précisément la fenêtre que la garde de démarrage ferme.
    Object.assign(entry.socket, DEAD_SOCKET_FIELDS);
    const host = nodes.get(entry.nodeId);
    if (host) (host.io as { sockets: { sockets: Map<string, unknown> } }).sockets.sockets.delete(socketId);
  };

  /**
   * Combien d'écoutes inter-nœuds ce nœud porte pour cet événement.
   *
   * C'est l'état du BUS, pas celui du handler : c'est le seul endroit où
   * « `dispose` a retiré son écoute » soit observable — un handler jeté dont
   * l'écoute survit continue d'écrire dans un registre que le témoin suivant
   * croit à lui, et aucune assertion de valeur ne peut le voir.
   */
  const interServerListenerCount = (nodeId: string, event: string): number =>
    (interServerListeners.get(nodeId)?.get(event) ?? []).length;

  /** Les boucles que le canal a vues — un témoin les assert à VIDE. */
  const interServerLoopsSeen = (): readonly string[] => [...interServerLoops];

  return { addNode, open, close, sockets, interServerListenerCount, interServerLoopsSeen };
}
