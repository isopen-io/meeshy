import { jest } from '@jest/globals';

/**
 * Rend un double d'`io` complet pour les salles d'appel (#26465) : la production
 * y lit `local` (ce nœud) et y ordonne `socketsLeave`, là où elle listait la
 * salle puis appelait `leave` socket par socket.
 *
 * Le double garde une seule source, la liste que la suite donne à `io.in` : elle
 * vaut pour ce nœud comme pour la grappe (la passerelle tourne seule). L'ordre
 * local fait sortir CHAQUE socket de cette liste par son propre `leave`, comme
 * Socket.IO — les témoins qui l'observent gardent donc leurs assertions. L'ordre
 * de grappe ne concerne que d'autres nœuds : il n'a rien à faire ici.
 */
type Listed = { readonly leave?: (room: string) => unknown };
type RoomHandle = { fetchSockets?: () => Promise<readonly Listed[]>; socketsLeave?: (room: string) => unknown };
type RoomDouble = { in: (room: string) => unknown };

export function withLocalRooms<T extends RoomDouble>(io: T): T & { local: { in: (room: string) => RoomHandle } } {
  const cluster = new Proxy(io.in as (room: string) => RoomHandle, {
    apply: (target, self, args: [string]) => {
      const handle = Reflect.apply(target, self, args) as RoomHandle;
      return handle.socketsLeave ? handle : Object.assign(handle, { socketsLeave: jest.fn() });
    },
  });
  const local = {
    in: (room: string): RoomHandle => {
      const handle = cluster(room);
      return {
        fetchSockets: handle.fetchSockets,
        socketsLeave: (target) => {
          void handle.fetchSockets?.().then((listed) => listed.forEach((s) => s.leave?.(target))).catch(() => undefined);
        },
      };
    },
  };
  return Object.assign(io, { in: cluster, local });
}
