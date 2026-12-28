import { ROOMS } from '@meeshy/shared/types/socketio-events';
import { personalRoomKeyOf, type ConversationRoomSocket } from './conversationRoomOccupants';
import { readRoomSockets } from './boundedRoomRead';

/**
 * **LE REGISTRE DES REGARDS D'UNE SOCKET, LISIBLE DEPUIS TOUTE LA GRAPPE**
 * (#23599, suivi du constat C8 de l'audit de #21081).
 *
 * `ConversationViewingHandler.bySocket` / `byConversation` sont des `Map`
 * d'INSTANCE : elles savent quels écrans CETTE passerelle a vu s'ouvrir. Les
 * deux questions du handler y étaient posées, donc à un seul nœud —
 *
 * - `viewersOf(c)` : QUI regarde cette conversation. Elle alimente l'instantané
 *   `viewing:snapshot` (`alreadyHere`), c'est-à-dire la seule chose qui apprend
 *   à un pair qui ouvre son écran que quelqu'un est déjà là.
 * - `isHere(u, c)` : CE compte regarde-t-il encore, depuis un de ses appareils.
 *   Elle décide si une fermeture d'écran rétracte le point ou se tait, et elle
 *   est lue en plus par la SONDE `isViewingAnyConversation`.
 *
 * À deux nœuds, un lecteur hébergé ailleurs est invisible : l'instantané
 * l'omet, et la sonde répond « pas ici » pour lui.
 *
 * **Ce n'est PAS une fuite** — on omet des lecteurs, on n'en révèle aucun — et
 * à UN nœud ces cartes SONT la vérité, ce que le dépôt déploie aujourd'hui
 * (`container_name` fixe, aucun `replicas` : N = 1, le compte de #21946).
 * Latent, pas mesuré ; il s'ouvre le jour où #9232 monte la seconde passerelle.
 *
 * ─── POURQUOI `socket.data`, ET NON UN JEU DE CLÉS REDIS ─────────────────────
 *
 * Même arbitrage que son jumeau de la frappe (#23598), et pour les trois mêmes
 * raisons, dans l'ordre où elles décident :
 *
 * 1. **Le précédent est dans le dépôt** : `disconnectSession.ts` lit déjà
 *    `socket.data?.[SOCKET_SESSION_ID]` sur les sockets rendues par
 *    `fetchSockets()`, et `socketReachability.ts` y range un fait de socket.
 * 2. **L'état MEURT AVEC LA SOCKET.** Un jeu de clés à durée de vie fuirait sur
 *    un nœud qui tombe, et son TTL devrait s'aligner sur une péremption côté
 *    client. Une socket disparue n'est plus rendue par l'adaptateur : elle ne
 *    regarde plus, et la propriété est STRUCTURELLE, pas réglée.
 * 3. **Aucun espace de noms neuf à allouer**, donc aucune collision à arbitrer
 *    (#5102).
 *
 * ─── LE REGISTRE EST UN TABLEAU, ET C'EST UNE CONTRAINTE DE TRANSPORT ────────
 *
 * **Mesuré dans l'adaptateur, pas supposé** :
 * `@socket.io/redis-adapter@8.3.0` répond à `FETCH_SOCKETS` par
 *
 * ```js
 * JSON.stringify({ id, handshake, rooms: [...socket.rooms], data: socket.data })
 * ```
 *
 * `socket.data` traverse donc la grappe — **et il traverse `JSON.stringify`** :
 * un `Set` y arriverait `{}`, présent, tronqué et MUET. Le registre est un
 * TABLEAU pour cette raison seule. Sa jumelle `SOCKET_REACHABILITY` range un
 * `ReadonlySet` dans ce même sac, correctement, parce que `liveSocketsOf` ne lit
 * que le namespace local : **la forme sérialisable d'une donnée de
 * `socket.data` dépend de qui la LIT, pas de qui l'écrit.**
 *
 * Rien de neuf ne FUIT par ce transport : la réponse porte déjà `rooms`, donc
 * `conversation:<id>` pour chaque room rejointe. Ce lot y ajoute LESQUELLES
 * sont ouvertes au premier plan.
 *
 * ─── L'IDENTITÉ SE LIT DANS LES ROOMS, JAMAIS DANS LE SAC ────────────────────
 *
 * Le sac ne porte que des identifiants de conversation ; le lecteur est nommé
 * par sa room personnelle (`personalRoomKeyOf`). C'est la règle de
 * `conversationRoomOccupants` et sa raison vaut ici mot pour mot : la clé d'un
 * invité de lien est son `Participant.id`, jamais la valeur de son
 * `X-Session-Token`, que `socket.data` ferait voyager entre les nœuds.
 */
export const SOCKET_VIEWING = 'meeshyViewing';

/**
 * Le même registre pour « épie la conversation » (#26256), sous sa propre clé.
 * Il ne répond qu'à « un AUTRE appareil de ce compte épie-t-il encore ? », et
 * n'est écrit que pour un épiage annoncé à toute la conversation : celui d'un
 * fantôme n'y entre jamais.
 */
export const SOCKET_PEEKING = 'meeshyPeeking';

type ViewingBagKey = typeof SOCKET_VIEWING | typeof SOCKET_PEEKING;

/**
 * Une socket dont on LIT le registre : locale ou distante.
 *
 * **`data` est REQUIS, et `unknown` ne le rend pas facultatif.** Un port qui le
 * déclarerait optionnel laisserait un double l'omettre, et l'omission rend
 * « personne ne regarde » — donc la rétractation et l'instantané vide, donc un
 * témoin VERT sur une garde inerte. C'est la question de #22161 posée à ce
 * port : non pas « nomme-t-il ce qu'il emploie ? » mais **« qu'est-ce qu'il
 * INTERDIT, et à qui ? »**.
 */
export type ViewingDeviceSocket = ConversationRoomSocket & { readonly data: unknown };

/**
 * La surface d'`io` que ce module exige. Volontairement un SUR-ENSEMBLE de
 * `ConversationRoomIO` — un `ViewingDeviceIO` lui est assignable — pour que le
 * handler n'ait qu'UNE porte à câbler, et non une intersection dont `in()`
 * deviendrait une surcharge.
 */
export type ViewingDeviceIO = {
  in(room: string): { fetchSockets(): Promise<readonly ViewingDeviceSocket[]> };
};

/** Une socket dont on ÉCRIT le registre — donc locale, donc mutable. */
export type ViewingCarrier = { readonly id: string; data?: unknown };

/** Une socket dont on LIT le sac, sans rien exiger de plus. */
export type ViewingBagHolder = { readonly data: unknown };

/** Les conversations que CETTE socket tient ouvertes au premier plan. */
export function readViewedConversations(
  socket: ViewingBagHolder | ViewingCarrier | undefined,
  key: ViewingBagKey = SOCKET_VIEWING,
): readonly string[] {
  const bag = socket?.data as Record<string, unknown> | undefined;
  const stored = bag?.[key];
  // Un sac venu d'un AUTRE nœud a traversé `JSON.parse` : rien ne garantit sa
  // forme, et un non-tableau se lit « je ne sais pas », jamais « il y en a ».
  if (!Array.isArray(stored)) return [];
  return stored.filter((id): id is string => typeof id === 'string' && id.length > 0);
}

function writeViewedConversations(socket: ViewingCarrier, conversationIds: readonly string[], key: ViewingBagKey): void {
  const bag = (socket.data ?? {}) as Record<string, unknown>;
  if (conversationIds.length === 0) delete bag[key];
  else bag[key] = [...conversationIds];
  socket.data = bag;
}

/** CETTE socket tient cette conversation ouverte. Idempotent. */
export function noteViewing(socket: ViewingCarrier, conversationId: string, key: ViewingBagKey = SOCKET_VIEWING): void {
  const current = readViewedConversations(socket, key);
  if (current.includes(conversationId)) return;
  writeViewedConversations(socket, [...current, conversationId], key);
}

/** CETTE socket ne tient plus ces conversations ouvertes. Idempotent. */
export function noteViewingStopped(
  socket: ViewingCarrier,
  conversationIds: readonly string[],
  key: ViewingBagKey = SOCKET_VIEWING,
): void {
  const current = readViewedConversations(socket, key);
  const remaining = current.filter((id) => !conversationIds.includes(id));
  if (remaining.length === current.length) return;
  writeViewedConversations(socket, remaining, key);
}

/** CETTE socket ne tient plus rien ouvert. */
export function noteViewingCleared(socket: ViewingCarrier): void {
  writeViewedConversations(socket, [], SOCKET_VIEWING);
}

/**
 * L'échéance des deux lectures de ce module.
 *
 * Même raison et même valeur qu'`OCCUPANT_READ_DEADLINE_MS`, et **redéclarée
 * plutôt qu'importée** : les deux répondent à deux questions, et rien ne
 * garantit qu'elles doivent toujours s'accorder sur leur patience. Leur
 * ÉGALITÉ d'aujourd'hui est une coïncidence de mesure, pas un invariant — et
 * un défaut partagé dans `boundedRoomRead` en ferait un invariant par accident.
 *
 * Une seconde est très au-dessus de tout ce que le relevé de #21082 a mesuré
 * (924 µs au pire, à deux nœuds et 200 sockets), et elle plafonne au passage le
 * `requestsTimeout` de 5 s que l'adaptateur appliquerait à l'étape suivante.
 */
export const VIEWING_READ_DEADLINE_MS = 1_000;

/**
 * Ce que la lecture des regards d'une room rend, en DEUX phrases et non une.
 *
 * `[]` ne pouvait pas distinguer « personne ne regarde » (une affirmation) de
 * « je n'ai rien lu » (une panne), et l'appelant n'arbitre pas les deux pareil.
 */
export type ClusterViewers =
  | { readonly kind: 'viewers'; readonly userIds: ReadonlySet<string> }
  | { readonly kind: 'unproven'; readonly cause: 'fetch-failed' | 'fetch-timeout' };

/**
 * QUI tient `conversationId` ouverte, sur toute la grappe.
 *
 * Ne lève pas, et ne PEND pas.
 *
 * **Une socket qui regarde SANS identité lisible est simplement ABSENTE du
 * résultat — pas un `unproven`.** C'est l'arbitrage inverse de
 * `conversationRoomOccupantKeys`, qui rend `unproven` dans ce cas, et les deux
 * sont justes parce que les deux listes n'ont pas le même sens : là-bas une
 * EXCLUSION, dont un membre innommable est une fuite (« aucune `except` ne peut
 * l'atteindre ») ; ici une INCLUSION, dont un membre innommable est un point
 * « ici » qui ne s'allume pas. Une liste de présence échoue en montrant moins ;
 * jamais en montrant plus.
 *
 * > La question à poser à un verdict emprunté à un module voisin n'est pas
 * > « quel verdict rend-il ? » mais **« sa liste dit-elle qui RECEVRA ou qui ne
 * > recevra PAS ? »** — c'est le sens de la liste qui décide du sens de l'échec.
 */
export async function clusterViewersOf(input: {
  readonly io: ViewingDeviceIO;
  readonly conversationId: string;
  readonly onError: (error: unknown) => void;
  readonly onSocketWithoutPersonalRoom?: (socketId: string) => void;
  /** L'échéance, paramétrable pour qu'un témoin l'ATTEIGNE sans attendre 1 s. */
  readonly deadlineMs?: number;
  readonly onDeadline?: () => void;
}): Promise<ClusterViewers> {
  const outcome = await readRoomSockets<ViewingDeviceSocket>({
    io: input.io,
    room: ROOMS.conversation(input.conversationId),
    deadlineMs: input.deadlineMs ?? VIEWING_READ_DEADLINE_MS,
    onError: input.onError,
    onDeadline: input.onDeadline,
  });
  if (outcome.kind === 'unproven') return outcome;

  const userIds = new Set<string>();
  for (const socket of outcome.sockets) {
    if (!readViewedConversations(socket).includes(input.conversationId)) continue;
    const key = personalRoomKeyOf(socket);
    if (key === null || key === '' || key === 'ambiguous') {
      input.onSocketWithoutPersonalRoom?.(socket.id);
      continue;
    }
    userIds.add(key);
  }
  return { kind: 'viewers', userIds };
}

/**
 * Ce que la lecture des AUTRES APPAREILS d'un compte rend, en TROIS phrases.
 *
 * `'unproven'` est le troisième état d'une promesse — ni tenue, ni rejetée — et
 * il ne s'écrase pas sur `'read'` avec un ensemble vide : « aucun autre
 * appareil ne regarde » est une AFFIRMATION, et une lecture tombée n'en produit
 * aucune.
 */
export type ViewingPeerDevices =
  | { readonly kind: 'read'; readonly conversationIds: ReadonlySet<string> }
  | { readonly kind: 'unproven'; readonly cause: 'fetch-failed' | 'fetch-timeout' };

/**
 * Les conversations qu'un AUTRE appareil de ce compte tient encore ouvertes,
 * sur toute la grappe.
 *
 * Ne lève pas, et ne PEND pas.
 *
 * **Une seule lecture répond pour TOUTES les conversations** : l'appelant qui
 * rétracte N écrans d'un coup (le départ d'une socket) interroge la grappe une
 * fois, pas N.
 *
 * La room interrogée est la **PERSONNELLE**, jamais celle de la conversation :
 * la question ne porte que sur les appareils de ce compte, et dans le salon
 * global `meeshy` la room de conversation contient à peu près toute la grappe
 * (#21124). C'est aussi la plus petite room qui réponde.
 *
 * `exceptSocketIds` sont les sockets qui POSENT la question. Leur registre est
 * normalement déjà vidé quand elles demandent — les deux appelants retirent
 * avant d'interroger — mais l'exclusion est REQUISE plutôt que déduite de cet
 * ordre :
 * pendant `disconnecting`, une socket est encore dans ses rooms et son sac
 * survit à ce que le handler croit avoir retiré, et deux appareils du même
 * compte qui partent ensemble se verraient alors regarder l'un l'autre et se
 * tairaient tous les deux — un point « ici » allumé pour toujours, symptôme
 * NEUF que ce lot aurait introduit.
 */
export async function viewingPeerDevices(input: {
  readonly io: ViewingDeviceIO;
  /** La clé de room PERSONNELLE du lecteur — `User.id`, ou `Participant.id` pour un invité de lien. */
  readonly personalRoomKey: string;
  /**
   * Les sockets qui POSENT la question — exclues de la lecture.
   *
   * Un ENSEMBLE, et non une socket : le chemin du membre parti rétracte
   * plusieurs appareils d'un même compte en un geste, et une seule exclusion
   * laisserait les autres se voir elles-mêmes.
   */
  readonly exceptSocketIds: ReadonlySet<string>;
  /** Le registre interrogé : « regarde » par défaut, ou « épie » (#26256). */
  readonly bagKey?: ViewingBagKey;
  readonly onError: (error: unknown) => void;
  readonly deadlineMs?: number;
  readonly onDeadline?: () => void;
}): Promise<ViewingPeerDevices> {
  const outcome = await readRoomSockets<ViewingDeviceSocket>({
    io: input.io,
    room: ROOMS.user(input.personalRoomKey),
    deadlineMs: input.deadlineMs ?? VIEWING_READ_DEADLINE_MS,
    onError: input.onError,
    onDeadline: input.onDeadline,
  });
  if (outcome.kind === 'unproven') return outcome;

  const conversationIds = new Set<string>();
  for (const socket of outcome.sockets) {
    if (input.exceptSocketIds.has(socket.id)) continue;
    for (const conversationId of readViewedConversations(socket, input.bagKey)) conversationIds.add(conversationId);
  }
  return { kind: 'read', conversationIds };
}
