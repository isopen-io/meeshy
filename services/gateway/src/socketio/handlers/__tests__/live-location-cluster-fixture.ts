import { ROOMS } from '@meeshy/shared/types/socketio-events';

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
export type ClusterLocationSocket = {
  readonly id: string;
  readonly rooms: Set<string>;
  data: Record<string, unknown>;
  emit(event: string, data: unknown): void;
};

export type LocationClusterNode = {
  readonly io: unknown;
  readonly emissions: Array<{ room: string; event: string; data: unknown }>;
};

export function makeLiveLocationCluster() {
  const sockets = new Map<string, { socket: ClusterLocationSocket; nodeId: string; direct: Array<{ event: string; data: unknown }> }>();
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

  /** La réponse de l'adaptateur pour une socket d'un AUTRE nœud. */
  const serialized = (socket: ClusterLocationSocket) =>
    JSON.parse(JSON.stringify({ id: socket.id, rooms: [...socket.rooms], data: socket.data })) as {
      id: string;
      rooms: string[];
      data: Record<string, unknown>;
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
            .map(entry => (entry.nodeId === nodeId ? entry.socket : serialized(entry.socket))),
      }),
      // Le namespace LOCAL : ce nœud ne connaît que SES sockets, et c'est ce
      // qui fait qu'un miroir ne s'écrit que là où le partage est hébergé.
      sockets: {
        sockets: new Map<string, unknown>(),
      },
      serverSideEmit: (event: string, payload: unknown) => {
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
    const socket: ClusterLocationSocket = {
      id: input.socketId,
      rooms: new Set([
        input.socketId,
        ROOMS.user(input.userId),
        ...(input.conversationIds ?? []).map(id => ROOMS.conversation(id)),
      ]),
      data: {},
      emit: (event: string, data: unknown) => direct.push({ event, data }),
    };
    sockets.set(input.socketId, { socket, nodeId: input.nodeId, direct });
    const host = nodes.get(input.nodeId);
    if (host) (host.io as { sockets: { sockets: Map<string, unknown> } }).sockets.sockets.set(input.socketId, socket);
    return { socket, direct };
  };

  /** La socket a QUITTÉ la grappe : l'adaptateur ne la rend plus. */
  const close = (socketId: string) => {
    const entry = sockets.get(socketId);
    sockets.delete(socketId);
    if (!entry) return;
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
