import type { Server as SocketIOServer, Socket } from 'socket.io';
import type { CallEventsHandler } from './CallEventsHandler';
import type { ReactionMutationManager } from './broadcastReactionMutation';

/**
 * LE CÂBLAGE PAR SOCKET des événements d'appel, sorti du manager (#20982).
 *
 * `MeeshySocketIOManager` est hors budget de taille, et la règle est « on
 * extrait d'abord, on ajoute ensuite » : ce lot devait lui faire passer une
 * dépendance de plus (le transport des réactions), donc il commence par rendre
 * au dépôt les douze lignes que le bloc d'arguments y occupait. Le manager
 * appelle désormais ce module d'UNE ligne, comme les trois écouteurs déclarés
 * juste au-dessus (`listenContentCapture`, `listenE2EEDeviceChannels`,
 * `listenCircleLive`) — c'est la forme locale, pas une invention.
 *
 * Ce module ne décide rien : il projette les cartes du manager (`socketToUser`,
 * `connectedUsers`) sur les deux rappels que `setupCallEvents` demande, et
 * passe le reste. Toute LOI qui s'y glisserait serait au mauvais endroit.
 */
export type CallEventsWiringDeps = {
  readonly callEvents: Pick<CallEventsHandler, 'setupCallEvents'>;
  readonly io: SocketIOServer;
  readonly socketToUser: ReadonlyMap<string, string>;
  readonly connectedUsers: ReadonlyMap<string, { readonly id: string; readonly isAnonymous: boolean }>;
  /** #20982 — le transport des trois audiences d'une réaction d'appel. */
  readonly reactionMutations: ReactionMutationManager;
};

export function wireCallEvents(deps: CallEventsWiringDeps, socket: Socket): void {
  deps.callEvents.setupCallEvents(
    socket,
    deps.io,
    (socketId: string) => deps.socketToUser.get(socketId),
    (socketId: string) => {
      const userId = deps.socketToUser.get(socketId);
      if (!userId) return undefined;
      const user = deps.connectedUsers.get(userId);
      if (!user) return undefined;
      return { id: user.id, isAnonymous: user.isAnonymous };
    },
    deps.reactionMutations
  );
}
