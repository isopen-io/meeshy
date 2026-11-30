import { ROOMS } from '@meeshy/shared/types/socketio-events';

/**
 * QUI occupe la room d'une conversation — à l'échelle de la GRAPPE, jamais du
 * processus (#21081).
 *
 * `connectedUsers` et `userSockets` sont des cartes de PROCESSUS, et le dépôt
 * le dit lui-même (`socket-helpers.ts` : « un compte connecté à un autre nœud
 * n'y a pas d'entrée »). Toute loi d'audience bâtie dessus est donc NODE-LOCALE
 * pendant que l'émission, elle, traverse les nœuds — `attachSocketIORedisAdapter`
 * est posé dès que `REDIS_URL` l'est, ce que fait la production. Un lecteur que
 * la loi refuse, connecté ailleurs, n'a d'entrée dans aucune carte : il n'est
 * pas énuméré, donc pas exclu, et son nœud lui remet la charge.
 *
 * ─── POURQUOI LA ROOM, ET PAS LA TABLE DE PARTICIPATION ────────────────────
 *
 * Trois bornes étaient possibles, et elles ne répondent pas à la même question.
 *
 * | borne | ce qu'elle nomme | sa portée |
 * |---|---|---|
 * | `connectedUsers` | les comptes connectés À CE NŒUD | le PROCESSUS — le défaut |
 * | les participants ACTIFS | les membres, connectés ou non | la grappe, mais CROÎT avec l'appartenance |
 * | **les sockets de la ROOM** | **ceux qui peuvent RECEVOIR** | la grappe, et croît avec les OCCUPANTS |
 *
 * La troisième n'est pas une approximation des deux autres : c'est exactement
 * l'ensemble des destinataires de la diffusion. Quiconque n'y figure pas ne
 * reçoit RIEN — l'exclure serait sans objet. Elle garde donc la propriété que
 * #20990 était venu chercher (« la borne porte sur une quantité que la
 * passerelle CONTRÔLE, au lieu d'une qu'elle ne contrôle pas ») en lui rendant
 * la portée qui lui manquait, et elle est plus ÉTROITE que `connectedUsers` :
 * les occupants d'UNE room, non toutes les connexions du nœud.
 *
 * ─── LA CLÉ SE LIT DANS LES ROOMS, PAS DANS `socket.data` ──────────────────
 *
 * Chaque socket admise se tient dans sa room personnelle `ROOMS.user(clé)`, et
 * `admitPersonalRooms` (#20817) **refuse** celle qui n'a pas pu la rejoindre —
 * « aucune exclusion ne pourrait l'atteindre », dit son journal. La clé
 * personnelle est donc lisible sur toute socket présente, et `fetchSockets()`
 * la rend sur les sockets DISTANTES comme sur les locales (`socket.rooms` fait
 * partie de ce que l'adaptateur publie).
 *
 * C'est aussi ce qui évite de faire voyager un CREDENTIAL : la clé d'un invité
 * de lien est son `Participant.id` (§ Room Organization), jamais la valeur de
 * son `X-Session-Token`, que `socket.data` porterait.
 *
 * Le PRÉFIXE se DÉRIVE de `ROOMS.user`, il ne se recopie pas — même raison que
 * `separatedCompanionSpectators.ts` : le jour où le format change, un littéral
 * mentirait en silence.
 *
 * ─── LE COÛT, MESURÉ ET NON SUPPOSÉ (#21082) ──────────────────────────────
 *
 * Mesuré pour ce lot, sur un `redis-server` réel et des sockets réelles,
 * 200 appels par ligne, Node 22.23.5 — jamais hérité du relevé voisin, qui
 * portait sur la room d'un POST et sur une seule taille :
 *
 * | sockets dans la room | mémoire | Redis 1 nœud | Redis 2 nœuds |
 * |---|---|---|---|
 * | 1   | 2,6 µs | 135 µs | 203 µs |
 * | 10  | 2,1 µs | 65 µs  | 251 µs |
 * | 50  | 10,6 µs | 63 µs | 400 µs |
 * | 200 | 25,7 µs | 97 µs | 924 µs |
 *
 * **Une commande Redis par appel à un nœud (`PUBSUB NUMSUB`), deux à deux** —
 * l'adaptateur voit alors `numSub > 1`, publie une requête, attend les
 * `numSub - 1` réponses (chacune portant le `handshake` complet de chaque
 * socket de la room) et **REJETTE** après `requestsTimeout`, 5 000 ms non
 * configurés. Ce rejet est un `'unproven'`, et l'appelant en décide : sur la
 * frappe, fail-CLOSED.
 *
 * Trois lectures de cette table, et il faut les trois :
 *
 * 1. **À UN nœud — la production d'aujourd'hui — le coût est PLAT** : la
 *    lecture est locale, `numSub <= 1` arrête l'adaptateur, et les ~65 µs sont
 *    l'aller-retour, non le balayage.
 * 2. **À DEUX nœuds, le terme dominant est la TAILLE de la room**, et il croît
 *    presque linéairement (×4,5 de 1 à 200 sockets). C'est la dépense que ce
 *    lot ajoute au chemin de frappe ; elle est à relire quand #9232 montera la
 *    seconde passerelle.
 * 3. **Ce que l'appel ne fait pas, c'est s'ajouter à coût constant** : il
 *    RÉTRÉCIT le `$in` de la lecture Mongo qui le suit, de « toutes les
 *    connexions du nœud » à « les occupants de CETTE room ».
 *
 * Et la FRÉQUENCE borne le tout : `StatusHandler` étrangle `typing:start` à
 * 2 s par (compte, conversation), et `retractTypingIn` rend la main avant toute
 * E/S sans entrée de suivi — soit au plus ~1 appel/s par frappeur et par
 * conversation, jamais un appel par frappe de touche.
 */

/** Un socket de la room, tel que `fetchSockets()` le rend — local ou distant. */
export type ConversationRoomSocket = {
  readonly id: string;
  readonly rooms: ReadonlySet<string>;
};

/**
 * La surface d'`io` que ce module exige, et rien de plus. Le `MeeshyIOServer`
 * de production la satisfait structurellement — c'est `tsc` au site d'appel qui
 * le prouve, jamais un cast.
 */
export type ConversationRoomIO = {
  in(room: string): { fetchSockets(): Promise<readonly ConversationRoomSocket[]> };
};

/**
 * Ce que la lecture des occupants rend, en DEUX phrases et non une.
 *
 * `[]` ne pouvait pas les distinguer — « la room est vide » (une affirmation)
 * et « je n'ai pas pu la lire » (une panne) — et la seconde, servie comme la
 * première, compose une liste de REFUS VIDE : la fuite exacte que ce module
 * ferme. C'est la même séparation que `LiveParticipantScan.complete`.
 */
export type ConversationRoomOccupants =
  | { readonly kind: 'keys'; readonly keys: readonly string[] }
  | { readonly kind: 'unproven'; readonly cause: 'fetch-failed' | 'socket-without-personal-room' };

const PREFIXE_ROOM_PERSONNELLE = ROOMS.user('');

const personalRoomKeyOf = (socket: ConversationRoomSocket): string | null => {
  for (const room of socket.rooms) {
    if (room.startsWith(PREFIXE_ROOM_PERSONNELLE)) return room.slice(PREFIXE_ROOM_PERSONNELLE.length);
  }
  return null;
};

/**
 * Les clés personnelles des occupants de `ROOMS.conversation(conversationId)`,
 * sur toute la grappe.
 *
 * Ne lève pas : une lecture tombée rend `'unproven'`, soit « je n'ai rien
 * prouvé » — jamais « il n'y a personne ».
 *
 * **Une socket SANS room personnelle rend `'unproven'`, et c'est délibéré.**
 * Elle est innommable pour une exclusion : aucune `except` ne peut l'atteindre,
 * donc rien ne garantirait que la loi la tait. C'est le cas qu'`admitPersonalRooms`
 * (#20817) rend impossible en refusant la socket à l'admission — ce verdict
 * est donc la RÉCIPROQUE de cet invariant, et un rouge ici nommerait sa
 * rupture plutôt que de la servir en silence.
 */
export async function conversationRoomOccupantKeys(input: {
  readonly io: ConversationRoomIO;
  readonly conversationId: string;
  readonly onError: (error: unknown) => void;
  readonly onSocketWithoutPersonalRoom: (socketId: string) => void;
}): Promise<ConversationRoomOccupants> {
  let sockets: readonly ConversationRoomSocket[];
  try {
    sockets = await input.io.in(ROOMS.conversation(input.conversationId)).fetchSockets();
  } catch (error) {
    input.onError(error);
    return { kind: 'unproven', cause: 'fetch-failed' };
  }

  const keys = new Set<string>();
  for (const socket of sockets ?? []) {
    const key = personalRoomKeyOf(socket);
    if (key === null || key === '') {
      input.onSocketWithoutPersonalRoom(socket.id);
      return { kind: 'unproven', cause: 'socket-without-personal-room' };
    }
    keys.add(key);
  }
  return { kind: 'keys', keys: [...keys] };
}
