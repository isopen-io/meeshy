import { ROOMS } from '@meeshy/shared/types/socketio-events';

/**
 * LE MONDE DE GRAPPE DES DEUX HARNAIS DU REGARD (#23599).
 *
 * Les deux suites de `ConversationViewingHandler` construisaient chacune leur
 * double d'`io`, à deux méthodes près identiques. Depuis que le registre des
 * regards se lit sur la grappe, ce double doit répondre à `in(room).fetchSockets()`
 * — et **un double qui l'omet ne rougit pas : il rend « personne ne regarde »**,
 * donc l'instantané vide et la rétractation, c'est-à-dire un témoin VERT sur une
 * garde inerte. C'est la question de #22161 posée à un harnais : non pas
 * « énumère-t-il ce que la production appelle ? » mais « que rend-il quand il
 * ne l'énumère pas ? ».
 *
 * D'où un site UNIQUE, et d'où le fait qu'il MODÉLISE la grappe au lieu de
 * rendre une liste vide : les sockets qu'il connecte sont celles que la lecture
 * rend, avec leurs rooms et leur sac. Un double qui rendrait `[]` serait
 * silencieusement en désaccord avec la carte d'instance du handler.
 *
 * ─── CE DOUBLE NE MODÉLISE PAS L'INSTANT D'UNE LECTURE (#23687) ─────────────
 *
 * `fetchSockets` compose sa réponse **à la résolution**, donc il voit tout ce
 * qui s'est passé depuis l'appel. La réponse de l'adaptateur est au contraire
 * un INSTANTANÉ pris À L'APPEL. L'écart est sans conséquence tant que rien ne
 * s'exécute entre les deux — c'est-à-dire pour tous les témoins de VALEUR —
 * et il EFFACE la propriété que cherche un témoin d'ENTRELACEMENT : la lecture
 * de grappe y sait déjà ce que seule la carte d'instance peut savoir, si bien
 * qu'un témoin de la relecture locale reste VERT même quand on la supprime.
 * Mesuré : trois témoins de `ConversationViewingHandler.interleaving-23687`
 * ne tombaient sous AUCUNE de leurs mutations avant que leur harnais prenne
 * son instantané à l'appel (`gatedSnapshot`, dans cette suite).
 *
 * Un témoin qui fait courir quelque chose pendant une lecture de grappe
 * construit donc son propre double par-dessus celui-ci ; ce site reste le
 * modèle de la POPULATION, pas celui du TEMPS.
 *
 * **La room PERSONNELLE fait partie du modèle**, et ce n'est pas un détail de
 * confort : c'est par elle que la lecture NOMME un lecteur
 * (`personalRoomKeyOf`), parce que la clé d'un invité de lien est son
 * `Participant.id` et non la valeur de son jeton de session, que `socket.data`
 * ferait voyager. La production la garantit — `admitPersonalRooms` (#20817)
 * REFUSE la socket qui n'a pas pu la rejoindre — et un harnais qui l'omettrait
 * rendrait toute socket innommable, donc absente de chaque instantané.
 */
export type Emission = { room: string | readonly string[]; except: readonly string[]; event: string; data: unknown };

export type ClusterSocket = {
  id: string;
  rooms: Set<string>;
  /**
   * REQUIS, comme le port de production l'exige (`ViewingDeviceSocket`).
   * L'interdiction qu'il énonce — « un double qui omet `data` rend *personne
   * ne regarde*, donc un témoin VERT sur une garde inerte » — ne valait QUE
   * sur la production tant que ce double le déclarait facultatif : c'est-à-dire
   * pas là où le doc-comment dit qu'elle sert (#23599, constat d'audit).
   */
  data: Record<string, unknown>;
  emit(event: string, data: unknown): void;
  join(room: string): Promise<void>;
  leave(room: string): Promise<void>;
};

export function makeViewingCluster() {
  const sockets = new Map<string, ClusterSocket>();

  /**
   * UN NŒUD de la grappe : son propre `io`, ses propres émissions, et la MÊME
   * population de sockets — c'est exactement ce que l'adaptateur Redis rend, et
   * c'est ce qui rend un témoin inter-nœuds possible sans deux processus.
   *
   * Chaque handler reçoit le `io` d'un nœud et ses propres cartes d'instance :
   * la séparation qu'on veut éprouver est celle des CARTES, pas celle des
   * sockets.
   */
  const node = () => {
    const emissions: Emission[] = [];
    const io = {
      to: (room: string | string[]) => ({
        except: (except: string[]) => ({
          emit: (event: string, data: unknown) => emissions.push({ room, except, event, data }),
        }),
      }),
      in: (room: string) => ({
        fetchSockets: async () => [...sockets.values()].filter(socket => socket.rooms.has(room)),
      }),
    };
    return { io, emissions };
  };

  const { io, emissions } = node();

  /**
   * Une socket du monde. `userId` à `null` modélise celle dont
   * l'authentification n'a pas abouti (#9047) : elle n'a pas de room
   * personnelle, donc aucune lecture ne peut la nommer — ce que la production
   * garantit aussi, en la refusant à l'admission.
   */
  const open = (userId: string | null, socketId: string, conversationIds: readonly string[] = []) => {
    const direct: Array<{ event: string; data: unknown }> = [];
    const socket: ClusterSocket = {
      id: socketId,
      rooms: new Set([
        socketId,
        ...(userId === null ? [] : [ROOMS.user(userId)]),
        ...conversationIds.map(id => ROOMS.conversation(id)),
      ]),
      data: {},
      emit: (event: string, data: unknown) => direct.push({ event, data }),
      join: async (room: string) => {
        socket.rooms.add(room);
      },
      // `leave` MANQUAIT au double (#16654) : la room est une autorisation mise
      // en cache, et un double qui ne sait pas la quitter ne peut attester
      // aucune expiration. Socket.IO retire de `rooms` — le double aussi.
      leave: async (room: string) => {
        socket.rooms.delete(room);
      },
    };
    sockets.set(socketId, socket);
    return { socket, direct };
  };

  /** La socket a QUITTÉ la grappe : l'adaptateur ne la rend plus. */
  const close = (socketId: string) => {
    sockets.delete(socketId);
  };

  return { io, emissions, sockets, open, close, node };
}
