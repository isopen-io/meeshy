import { ROOMS } from '@meeshy/shared/types/socketio-events';
import type { ConversationRoomSocket } from './conversationRoomOccupants';

/**
 * **LE REGISTRE DE LA FRAPPE D'UNE SOCKET, LISIBLE DEPUIS TOUTE LA GRAPPE**
 * (#23598, suivi du constat C8 de l'audit de #21081).
 *
 * `StatusHandler.activeTypers` est une `Map` d'INSTANCE : elle sait quelles
 * conversations CETTE passerelle a vu frapper. La SUPPRESSION MULTI-APPAREIL —
 * les deux `anotherIsTyping`, qui taisent un `typing:stop` tant qu'un AUTRE
 * appareil du même compte écrit encore — posait sa question à cette carte, donc
 * à un seul nœud. À deux nœuds, un second appareil connecté ailleurs est
 * invisible : le `typing:stop` du premier rétracte une pastille « écrit… » que
 * le second doit encore faire afficher.
 *
 * ─── POURQUOI `socket.data` ET NON UN JEU DE CLÉS REDIS ──────────────────────
 *
 * Trois raisons, dans l'ordre où elles décident :
 *
 * 1. **Le précédent est dans le dépôt** : `disconnectSession.ts` lit déjà
 *    `socket.data?.[SOCKET_SESSION_ID]` sur les sockets rendues par
 *    `fetchSockets()` de la room personnelle. Même question, même porte.
 * 2. **L'état MEURT AVEC LA SOCKET.** Un jeu de clés Redis à durée de vie fuit
 *    sur un nœud qui tombe — il faudrait aligner ce TTL sur la péremption de
 *    15 s des trois clients, et une pastille fantôme survivrait au nœud qui
 *    l'a posée. Ici, une socket disparue n'est plus rendue par l'adaptateur,
 *    donc elle ne frappe plus : la propriété est STRUCTURELLE, pas réglée.
 * 3. **Aucun nouvel espace de noms à allouer**, donc aucune collision à
 *    arbitrer (#5102).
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
 * `socket.data` traverse donc bien la grappe — **et il traverse
 * `JSON.stringify`**. Un `Set` y arriverait `{}` : présent, tronqué, et MUET.
 * Le registre est donc un TABLEAU, et il l'est pour cette raison seule.
 *
 * > Sa JUMELLE du dépôt n'a pas la même contrainte, et c'est ce qui rend le
 * > piège vraisemblable : `SOCKET_REACHABILITY` (`socketReachability.ts`)
 * > stocke un `ReadonlySet` dans ce même sac — correctement, parce que
 * > `liveSocketsOf` ne lit QUE le namespace local. **La forme sérialisable
 * > d'une donnée de `socket.data` dépend de qui la LIT, pas de qui l'écrit.**
 *
 * Et rien de neuf ne FUIT par ce transport : la réponse ci-dessus porte déjà
 * `rooms`, donc `conversation:<id>` pour chaque room rejointe. Les
 * identifiants de conversation d'une socket voyagent entre nœuds depuis que
 * l'adaptateur est câblé ; ce lot y ajoute lesquelles sont en cours de frappe.
 */
export const SOCKET_TYPING = 'meeshyTyping';

/**
 * La socket telle que ce module la lit : celle des occupants d'une room, plus
 * son sac.
 *
 * **`data` est REQUIS, et `unknown` ne le rend pas facultatif.** Un port qui le
 * déclarerait optionnel laisserait un double l'omettre, et l'omission rend
 * « aucun autre appareil ne frappe » — c'est-à-dire la RÉTRACTION, donc un
 * témoin VERT sur une garde inerte. C'est la question de #22161 posée à ce
 * port : non pas « nomme-t-il ce qu'il emploie ? » mais **« qu'est-ce qu'il
 * INTERDIT, et à qui ? »**.
 */
export type TypingDeviceSocket = ConversationRoomSocket & { readonly data: unknown };

/**
 * La surface d'`io` que ce module exige. Elle est volontairement un
 * SUR-ENSEMBLE de `ConversationRoomIO` — un `TypingDeviceIO` lui est
 * assignable — pour que `StatusHandler` n'ait qu'UNE porte à câbler, et non
 * une intersection dont `in()` deviendrait une surcharge.
 */
export type TypingDeviceIO = {
  in(room: string): { fetchSockets(): Promise<readonly TypingDeviceSocket[]> };
};

/** Une socket dont on ÉCRIT le registre — donc locale, donc mutable. */
export type TypingCarrier = { readonly id: string; data?: unknown };

/**
 * Une socket dont on LIT le registre : locale ou distante.
 *
 * Le type est volontairement plus faible que les deux autres — ni `id`, ni
 * mutabilité — parce que la lecture n'en a pas besoin et que l'exiger
 * refuserait un `RemoteSocket` aussi bien qu'un sac nu. `data` y est le seul
 * champ, et il est REQUIS (voir `TypingDeviceSocket`).
 */
export type TypingBagHolder = { readonly data: unknown };

/** Les conversations où CETTE socket a diffusé une frappe non encore rétractée. */
export function readTypingConversations(socket: TypingBagHolder | TypingCarrier | undefined): readonly string[] {
  const bag = socket?.data as Record<string, unknown> | undefined;
  const stored = bag?.[SOCKET_TYPING];
  // Un sac venu d'un AUTRE nœud a traversé `JSON.parse` : rien ne garantit sa
  // forme, et un non-tableau se lit « je ne sais pas », jamais « il y en a ».
  if (!Array.isArray(stored)) return [];
  return stored.filter((id): id is string => typeof id === 'string' && id.length > 0);
}

function writeTypingConversations(socket: TypingCarrier, conversationIds: readonly string[]): void {
  const bag = (socket.data ?? {}) as Record<string, unknown>;
  if (conversationIds.length === 0) delete bag[SOCKET_TYPING];
  else bag[SOCKET_TYPING] = [...conversationIds];
  socket.data = bag;
}

/** CETTE socket frappe dans cette conversation. Idempotent. */
export function noteTypingIn(socket: TypingCarrier, conversationId: string): void {
  const current = readTypingConversations(socket);
  if (current.includes(conversationId)) return;
  writeTypingConversations(socket, [...current, conversationId]);
}

/** CETTE socket ne frappe plus dans cette conversation. Idempotent. */
export function noteTypingStopped(socket: TypingCarrier, conversationId: string): void {
  const current = readTypingConversations(socket);
  if (!current.includes(conversationId)) return;
  writeTypingConversations(socket, current.filter((id) => id !== conversationId));
}

/** CETTE socket ne frappe plus nulle part. */
export function noteTypingCleared(socket: TypingCarrier): void {
  writeTypingConversations(socket, []);
}

/**
 * Ce que la lecture des autres appareils rend, en TROIS phrases et non deux.
 *
 * `'unproven'` est le troisième état d'une promesse — ni tenue, ni rejetée
 * (§ `conversationRoomOccupants`, constat C1) — et il ne s'écrase pas sur
 * `'read'` avec un ensemble vide : « aucun autre appareil ne frappe » est une
 * AFFIRMATION, et une lecture tombée n'en produit aucune.
 */
export type TypingPeerDevices =
  | { readonly kind: 'read'; readonly conversationIds: ReadonlySet<string> }
  | { readonly kind: 'unproven'; readonly cause: 'fetch-failed' | 'fetch-timeout' };

/**
 * L'échéance de la lecture, et sans elle la garde ne s'arme JAMAIS quand Redis
 * est indisponible.
 *
 * Même raison, même valeur et même mesure qu'`OCCUPANT_READ_DEADLINE_MS`, que
 * ce chemin paie DÉJÀ deux lignes plus bas : `fetchSockets()` attend un
 * `PUBSUB NUMSUB` sur un client posé avec `maxRetriesPerRequest: null`, donc
 * une commande émise connexion coupée est mise en file INDÉFINIMENT — elle ne
 * rejette pas, donc aucun `catch` ne la voit, donc la promesse ne settle pas.
 *
 * La constante est redéclarée ici plutôt qu'importée : les deux lectures
 * répondent à deux questions, et rien ne garantit qu'elles doivent toujours
 * s'accorder sur leur patience. Leur ÉGALITÉ d'aujourd'hui est une
 * coïncidence de mesure, pas un invariant.
 */
export const TYPING_PEER_READ_DEADLINE_MS = 1_000;

/**
 * Les conversations où un AUTRE appareil de ce compte frappe encore, sur toute
 * la grappe.
 *
 * Ne lève pas, et ne PEND pas.
 *
 * **Une seule lecture répond pour TOUTES les conversations** : l'appelant qui
 * rétracte N conversations d'un coup (le départ d'une socket) interroge la
 * grappe une fois, pas N. C'est ce qui permet de poser la garde sur le chemin
 * de déconnexion sans en faire le chemin le plus cher du module.
 *
 * `exceptSocketId` est la socket qui POSE la question : pendant
 * `disconnecting`, elle est encore dans ses rooms et son sac porte encore sa
 * frappe. Sans cette exclusion, elle se verrait elle-même frapper et ne
 * rétracterait JAMAIS rien.
 */
export async function typingPeerDevices(input: {
  readonly io: TypingDeviceIO;
  /** La clé de room PERSONNELLE du frappeur — `User.id`, ou `Participant.id` pour un invité de lien. */
  readonly personalRoomKey: string;
  readonly exceptSocketId: string;
  readonly onError: (error: unknown) => void;
  /** L'échéance, paramétrable pour qu'un témoin l'ATTEIGNE sans attendre 1 s. */
  readonly deadlineMs?: number;
  readonly onDeadline?: () => void;
}): Promise<TypingPeerDevices> {
  // La lecture est enveloppée de façon à NE JAMAIS REJETER avant d'entrer dans
  // la course : une promesse abandonnée par `Promise.race` qui rejette plus
  // tard est un rejet SANS écouteur, ce qui termine le process sous le
  // `--unhandled-rejections=throw` par défaut de Node 22.
  // Le discriminant est une CHAÎNE et non un booléen : la passerelle compile en
  // `strict: false`, où le rétrécissement sur un littéral booléen ne tient pas.
  type ReadOutcome =
    | { readonly tag: 'read'; readonly sockets: readonly TypingDeviceSocket[] }
    | { readonly tag: 'failed'; readonly error: unknown };
  const read: Promise<ReadOutcome> = input.io
    .in(ROOMS.user(input.personalRoomKey))
    .fetchSockets()
    .then(
      (sockets): ReadOutcome => ({ tag: 'read', sockets }),
      (error): ReadOutcome => ({ tag: 'failed', error }),
    );

  let timer: ReturnType<typeof setTimeout> | undefined;
  const outcome = await Promise.race([
    read,
    new Promise<'deadline'>((resolve) => {
      timer = setTimeout(() => resolve('deadline'), input.deadlineMs ?? TYPING_PEER_READ_DEADLINE_MS);
      if (timer.unref) timer.unref();
    }),
  ]);
  if (timer !== undefined) clearTimeout(timer);

  if (outcome === 'deadline') {
    input.onDeadline?.();
    return { kind: 'unproven', cause: 'fetch-timeout' };
  }
  if (outcome.tag === 'failed') {
    input.onError(outcome.error);
    return { kind: 'unproven', cause: 'fetch-failed' };
  }

  const conversationIds = new Set<string>();
  for (const socket of outcome.sockets ?? []) {
    if (socket.id === input.exceptSocketId) continue;
    for (const conversationId of readTypingConversations(socket)) conversationIds.add(conversationId);
  }
  return { kind: 'read', conversationIds };
}

/**
 * « Un AUTRE appareil de ce compte frappe-t-il encore dans cette
 * conversation ? » — la question des deux `anotherIsTyping` de
 * `StatusHandler`, posée à la GRAPPE et non plus au seul processus (#23598).
 *
 * **La composition est l'essentiel du lot, et elle est MONOTONE** :
 *
 * | ce qu'on sait | verdict | ce que ça valait AVANT ce lot |
 * |---|---|---|
 * | une socket LOCALE frappe | taire | identique — aucune E/S, et Redis ne peut pas le dégrader |
 * | la grappe PROUVE qu'une socket distante frappe | taire | **le défaut** : on rétractait |
 * | la grappe PROUVE que non | rétracter | identique |
 * | la grappe n'a rien prouvé (`unproven`) | rétracter | identique |
 *
 * Le savoir LOCAL est donc interrogé D'ABORD, et pas seulement par économie :
 * c'est le seul des deux qu'une indisponibilité de Redis ne retire pas. Un lot
 * qui aurait remplacé la carte d'instance par cette lecture — UNE source de
 * vérité au lieu de deux, ce que le dépôt préfère d'ordinaire — aurait
 * RÉGRESSÉ le cas mono-nœud sur panne Redis, c'est-à-dire la seule topologie
 * que la production déploie (#9232 n'a pas monté la seconde passerelle).
 *
 * **Et l'arbitrage d'`unproven` est l'INVERSE de celui de
 * `_typingAudienceVerdict`**, qui est fail-CLOSED sur la même ligne. Les deux
 * sont justes parce qu'ils ne gardent pas la même chose : là-bas une
 * CONFIDENTIALITÉ (la loi des cercles, #14107 MSG-05), dont le pire cas n'est
 * pas borné ; ici une UX, dont le pire cas est une pastille fantôme que les
 * trois clients périment seuls en 15 s. Taire un `stop` sur la foi d'une panne
 * serait choisir le symptôme non borné.
 *
 * `localIsTyping` est passé plutôt que lu : la carte d'instance porte aussi
 * l'identité et la charge de la rétraction (cf. `retractTypingIn`), donc elle
 * reste chez son propriétaire — ce module n'en veut que le PRÉDICAT.
 */
export async function anotherDeviceIsTyping(input: {
  readonly io: TypingDeviceIO;
  /** La clé de room PERSONNELLE du frappeur — `User.id`, ou `Participant.id` pour un invité de lien. */
  readonly personalRoomKey: string;
  readonly conversationId: string;
  readonly exceptSocketId: string;
  /** Les sockets de ce compte connues de CE processus. */
  readonly localSocketIds: ReadonlySet<string> | undefined;
  readonly localIsTyping: (socketId: string, conversationId: string) => boolean;
  /**
   * La lecture de grappe, partagée par les conversations d'un même départ :
   * une socket qui frappait dans N conversations interroge la grappe UNE fois,
   * pas N.
   *
   * **Sa clé porte les DEUX paramètres de la lecture**, la room personnelle et
   * la socket exclue — jamais la seule room. Une lecture rend un ensemble dont
   * `exceptSocketId` a déjà retiré une socket : partagée entre deux socles
   * différents, elle leur servirait chacun l'exclusion de l'autre. Le cache est
   * local à un départ aujourd'hui, donc le cas n'est pas atteignable ; une clé
   * composée le rend impossible plutôt qu'interdit, ce qu'un commentaire seul
   * ne peut pas faire.
   */
  readonly peerCache?: Map<string, Promise<TypingPeerDevices>>;
  readonly onError: (error: unknown) => void;
  readonly onDeadline?: () => void;
  readonly deadlineMs?: number;
}): Promise<boolean> {
  for (const socketId of input.localSocketIds ?? []) {
    if (socketId === input.exceptSocketId) continue;
    if (input.localIsTyping(socketId, input.conversationId)) return true;
  }

  const cacheKey = `${input.personalRoomKey}\u0000${input.exceptSocketId}`;
  let pending = input.peerCache?.get(cacheKey);
  if (pending === undefined) {
    pending = typingPeerDevices({
      io: input.io,
      personalRoomKey: input.personalRoomKey,
      exceptSocketId: input.exceptSocketId,
      onError: input.onError,
      onDeadline: input.onDeadline,
      deadlineMs: input.deadlineMs,
    });
    input.peerCache?.set(cacheKey, pending);
  }
  const peers = await pending;
  if (peers.kind === 'unproven') return false;
  return peers.conversationIds.has(input.conversationId);
}
