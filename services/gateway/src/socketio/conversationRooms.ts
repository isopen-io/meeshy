/**
 * Les DEUX rooms d'une conversation, pour une socket qui en est membre (#26256).
 *
 * L'authentification met chaque socket dans la room de toutes ses
 * conversations ; les clients mobiles en SORTENT en fermant le fil
 * (`conversation:leave`). Ils sont alors sur la liste, là même où 👀 doit
 * paraître, et la room ne les atteint plus. `ROOMS.conversationClosed` les
 * garde joignables, sans leur rendre le contenu du fil ni rien changer au fait
 * de départ que lit la file hors ligne (`leftConversations`, #23892).
 *
 * On n'y entre que DEPUIS la room de la conversation, qui prouve
 * l'appartenance : un étranger qui envoie `conversation:leave` n'y gagne rien.
 * Et ce qui retire l'une retire l'autre (`expireConversationRooms`).
 */
import { ROOMS } from '@meeshy/shared/types/socketio-events';

type RoomSocket = {
  readonly rooms: ReadonlySet<string>;
  join(room: string): Promise<void> | void;
  leave(room: string): Promise<void> | void;
};

/** Tous les membres connectés, écran du fil ouvert ou non. Une socket dans les deux ne reçoit qu'une fois. */
export const everyMemberRooms = (conversationId: string): string[] => [
  ROOMS.conversation(conversationId),
  ROOMS.conversationClosed(conversationId),
];

/** L'écran du fil se ferme : la socket quitte la room, et reste joignable pour sa liste. */
export async function closeConversationScreen(socket: RoomSocket, conversationId: string): Promise<void> {
  const room = ROOMS.conversation(conversationId);
  if (socket.rooms.has(room)) await socket.join(ROOMS.conversationClosed(conversationId));
  await socket.leave(room);
}

/** L'écran du fil s'ouvre : la socket revient dans la room, et sort de l'autre. */
export async function openConversationScreen(socket: Pick<RoomSocket, 'join' | 'leave'>, conversationId: string): Promise<void> {
  await socket.join(ROOMS.conversation(conversationId));
  await socket.leave(ROOMS.conversationClosed(conversationId));
}

/** Cette socket n'a plus le droit d'être jointe pour cette conversation, sous aucune des deux rooms. */
export async function expireConversationRooms(socket: Pick<RoomSocket, 'leave'>, conversationId: string): Promise<void> {
  await Promise.all(everyMemberRooms(conversationId).map(room => socket.leave(room)));
}
