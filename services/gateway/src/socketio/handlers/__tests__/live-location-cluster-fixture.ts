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

  return { addNode, open, close, sockets };
}
