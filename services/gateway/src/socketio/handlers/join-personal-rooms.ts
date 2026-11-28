import type { Socket } from 'socket.io';
import { ROOMS } from '@meeshy/shared/types/socketio-events';

/**
 * #20817 — la jonction des rooms PERSONNELLES, et ce qu'elle a fait de chacune.
 *
 * Squelette posé tôt pour réserver le fichier (règle « la branche poussée
 * tôt ») ; le corps arrive avec son témoin rouge.
 */
export type PersonalRoomsVerdict = {
  readonly personalRoomJoined: boolean;
  readonly feedRoomJoined: boolean;
};

export async function joinPersonalRoomsWithRetry(
  _socket: Socket,
  _options: { readonly personalRoomKey: string; readonly withFeedRoom: boolean },
): Promise<PersonalRoomsVerdict> {
  void ROOMS;
  throw new Error('not implemented');
}
