import { ROOMS } from '@meeshy/shared/types/socketio-events';
import { readRoomSockets } from './boundedRoomRead';
import type { LiveDeviceState } from '@meeshy/shared/types/socketio-events';
import { servedLiveDeviceState, withDevice } from '../validation/live-device-state';

/**
 * **LE REGISTRE DES PARTAGES DE POSITION EN DIRECT, LISIBLE DEPUIS TOUTE LA
 * GRAPPE** (#23600, troisième et dernier de la famille ouverte par #23598 —
 * la frappe — et #23599 — le regard ; constat C8 de l'audit de #21081).
 *
 * `LocationHandler.sessions` est une `Map` d'INSTANCE : elle sait quels
 * partages CETTE passerelle a vu démarrer. `replayLiveLocationsTo` — le seul
 * rattrapage qui existe, `location:live-started` n'ayant pas de variante
 * « instantané » — ne parcourait qu'elle. À deux nœuds, un pair qui ouvre le
 * fil ne voit donc PAS une position pourtant vivante, et il ne la verra qu'au
 * `live-update` suivant de son porteur.
 *
 * **Ce n'est PAS une fuite** — on omet des partages, on n'en révèle aucun — et
 * à UN nœud la carte EST la vérité, ce que le dépôt déploie aujourd'hui
 * (`container_name` fixe, aucun `replicas` : N = 1, le compte de #21946).
 * Latent, pas mesuré ; il s'ouvre le jour où #9232 monte la seconde passerelle.
 *
 * **Ce lot a porté la LECTURE ; l'ÉCRITURE a suivi par #23711.** Un
 * `location:live-stop` reçu par un nœud qui n'héberge pas le partage diffusait
 * bien la rétractation sans retirer l'entrée de l'hôte : avant #23600 elle
 * n'était rejouée qu'aux arrivants de l'hôte, après, à ceux de tous les nœuds —
 * le rayon d'un défaut existant s'était élargi avec la lecture. Un canal
 * (`liveLocationStopRelay.ts`, `serverSideEmit`) porte désormais l'ordre aux
 * trois fins de vie qui n'arrivent pas par la socket du partageur.
 *
 * **Ce qui reste par nœud est NOMMÉ** : la PRÉEMPTION d'un démarrage (#23721 —
 * deux appareils d'un même compte sur deux nœuds laissent deux entrées) et la
 * coupure par BLOCAGE (#23722 — un FILTRE, pas une fin de vie, et la liste de
 * blocage ne voyage pas, cf. plus bas).
 *
 * ─── POURQUOI `socket.data`, ET NON UN JEU DE CLÉS REDIS ─────────────────────
 *
 * Les trois raisons de ses deux aînés tiennent ici (le précédent est dans le
 * dépôt — `disconnectSession.ts` lit déjà `socket.data` sur les sockets rendues
 * par `fetchSockets()` ; l'état MEURT AVEC LA SOCKET ; aucun espace de noms neuf
 * à allouer, donc aucune collision à arbitrer, #5102). **Mais ici la deuxième
 * n'est pas un confort : c'est l'invariant même de la feature.**
 *
 * Un partage porte un terme (`expiresAt`, jusqu'à huit heures), donc un jeu de
 * clés Redis aurait pour une fois une durée de vie ÉVIDENTE à poser — et c'est
 * exactement le piège. La PREMIÈRE fin de vie que ce handler existe pour
 * couvrir est la mort du socket du partageur, dont son en-tête écrit le coût :
 * « les pairs gardent une épingle qui se présente comme vivante, figée sur la
 * dernière position connue, jusqu'à `expiresAt` : **jusqu'à 8 heures** ». Une
 * clé qui survit à son nœud rejoue cette épingle à chaque arrivant pendant tout
 * ce temps. La forme qui a l'air la plus naturelle est donc celle qui
 * réintroduit le défaut d'origine, par le chemin du rattrapage.
 *
 * ─── LE REGISTRE EST UN TABLEAU D'ENTRÉES PLATES, ET LES DATES SONT DES
 *     NOMBRES ──────────────────────────────────────────────────────────────────
 *
 * **Mesuré dans l'adaptateur, pas supposé** :
 * `@socket.io/redis-adapter@8.3.0` répond à `FETCH_SOCKETS` par
 * `JSON.stringify({ id, handshake, rooms: [...socket.rooms], data: socket.data })`.
 * Le sac traverse donc la grappe, **et il traverse `JSON.stringify`**.
 *
 * #23599 y a nommé le piège du `Set`, qui arrive `{}` — présent, tronqué et
 * MUET. Celui d'une `Date` est de la même famille et **il est pire** :
 *
 * | forme écrite | ce qui arrive | ce que ça fait |
 * |---|---|---|
 * | `Set` | `{}` | l'ensemble est vide : on sert moins |
 * | `Date` | une CHAÎNE ISO | `now < entrée` compare une `Date` à une chaîne |
 *
 * Et cette comparaison ne lève pas, ne prévient pas, et ne rend pas « trop » :
 * un opérateur relationnel convertit la `Date` en NOMBRE et la chaîne ISO en
 * `NaN`, donc `now < expiresAt` est **`false` pour toute entrée distante**. Le
 * filtre de vivacité du rattrapage les élimine toutes, en silence, et le lot
 * paraît livré. Un `Set` dégradé se voit à l'inspection ; une chaîne ISO a
 * l'air d'une date, et c'est la forme qu'un contrôle de forme laisse passer.
 *
 * D'où des **épochs en millisecondes** sur le fil, converties aux frontières.
 *
 * ─── CE QUI VOYAGE, ET CE QUI NE VOYAGE PAS ─────────────────────────────────
 *
 * Le sac ne porte **que ce que le rattrapage SERT** — les huit champs de
 * `LocationLiveStartedEventData`, moins rien de plus.
 *
 * C'est une décision, et elle a deux moitiés :
 *
 * 1. **`blockRelated` NE VOYAGE PAS.** Le filtre d'annonce du partageur est
 *    inutile au rattrapage — celui-ci se filtre sur l'ensemble bidirectionnel
 *    de l'ARRIVANT, et l'en-tête de `LocationHandler` écrit pourquoi (une
 *    lecture par jonction, et l'ensemble retenu côté partageur peut avoir une
 *    minute). Le transporter mettrait sur le fil de la grappe la liste des
 *    comptes qu'un utilisateur a bloqués ou qui l'ont bloqué, pour rien.
 * 2. **UNE COORDONNÉE voyage, elle, et c'est NEUF.** Les deux aînés ne portent
 *    que des identifiants de conversation, et leur doc-comment peut écrire que
 *    « rien de neuf ne FUIT par ce transport : la réponse porte déjà `rooms` ».
 *    **Cette phrase est fausse ici**, et la recopier serait le défaut que le
 *    dépôt appelle une énumération héritée. Ce qu'on peut écrire à la place :
 *    le sac ne quitte jamais la passerelle (aucun client ne reçoit
 *    `socket.data` : la réponse `FETCH_SOCKETS` est consommée par du code de
 *    serveur), et la position d'un partageur est de toute façon déjà diffusée
 *    en clair à sa room à chaque point. Ce que le lot élargit est donc l'endroit
 *    où une coordonnée peut être LUE PAR ACCIDENT — tout appelant de
 *    `fetchSockets()` reçoit les sacs ENTIERS des sockets de la room, pas la
 *    seule clé qu'il demande. Les quatre familles qui lisent ces sacs
 *    (occupants, regard, frappe, joignabilité) ne journalisent aucune d'elles ;
 *    un lot qui se mettrait à journaliser un sac ouvrirait cette porte-là.
 * 3. **L'ÉTAT DU TÉLÉPHONE voyage aussi depuis #23812**, par le même chemin et
 *    sous la même justification : il est diffusé à la room à chaque point, donc
 *    le sac n'en porte rien que les pairs n'aient déjà. Il est minimal par
 *    construction (batterie au palier de 5 %, charge, type de réseau, date de
 *    réception en épochs), et un pair qui le relit le REJUGE champ par champ
 *    (`servedLiveDeviceState`) : un sac écrit par une version plus ancienne ou
 *    plus récente n'injecte jamais une clé que ce nœud ne nomme pas.
 *
 * ─── L'IDENTITÉ VIENT DU SAC, ICI, ET C'EST LÉGITIME ────────────────────────
 *
 * Ses deux aînés nomment le lecteur par sa room PERSONNELLE et jamais par le
 * sac : la clé d'un invité de lien est son `Participant.id`, jamais la valeur
 * de son `X-Session-Token`, qu'ils feraient autrement voyager.
 *
 * Ce module lit `userId` DANS le sac, et la différence n'est pas une entorse :
 * ce champ est celui que `LocationLiveStartedEventData.userId` porte **déjà aux
 * clients** à chaque annonce (`SocketUser.id`, c'est-à-dire `User.id`, ou
 * `Participant.id` pour un invité). Il n'y a donc aucun jeton à protéger, et
 * dériver l'identité de la room personnelle serait ici FAUX plutôt que prudent :
 * le propriétaire d'une session est le compte qui l'a démarrée, pas le socket
 * qui héberge le sac, et un second appareil du même compte ne doit pas
 * renommer le partage de son jumeau.
 */
export const SOCKET_LIVE_LOCATION = 'meeshyLiveLocation';

/**
 * Un partage en cours tel qu'il TRAVERSE la grappe : plat, sans `Date` et sans
 * `Set` (cf. l'en-tête), et strictement réduit à ce que le rattrapage sert.
 */
export type LiveLocationWireSession = {
  readonly conversationId: string;
  readonly userId: string;
  readonly username: string;
  readonly latitude: number;
  readonly longitude: number;
  readonly durationMinutes: number;
  /** Épochs en MILLISECONDES — une `Date` arriverait en chaîne ISO (cf. l'en-tête). */
  readonly startedAtMs: number;
  readonly expiresAtMs: number;
  /** #23812 — le dernier état du téléphone, que le rattrapage sert à l'arrivant. */
  readonly device?: LiveDeviceState;
};

/**
 * Le partage tel que le SERVEUR le tient — ce que la projection en LIT, et rien
 * de plus. Structurel : la session du handler en est un sur-type, celle du
 * rattrapage aussi.
 */
export type LiveLocationSessionSource = {
  readonly conversationId: string;
  readonly userId: string;
  readonly username: string;
  readonly latitude: number;
  readonly longitude: number;
  readonly durationMinutes: number;
  readonly startedAt: Date;
  readonly expiresAt: Date;
  readonly device?: LiveDeviceState;
};

/**
 * LA PROJECTION d'un partage sur le fil de la grappe — **site UNIQUE**.
 *
 * Elle est écrite À LA MAIN plutôt que par un `...session` amputé, et c'est le
 * point : `blockRelated` (l'ensemble du blocage) et `blockRelatedAt` ne doivent
 * pas voyager, et un spread les emporterait le jour où quelqu'un ajoute un
 * champ. Les deux `Date` deviennent des épochs (cf. l'en-tête).
 *
 * Elle vit ICI et non chez ses deux appelants — le registre qui MIROITE et le
 * rattrapage qui LIT — parce que deux exemplaires ont existé le temps d'une
 * extraction, et qu'une projection dédoublée est une jumelle divergente dont la
 * dérive ne rougit pas : les deux moitiés du miroir cesseraient de parler de la
 * même chose, et c'est le lecteur distant qui le découvrirait.
 */
export const toWireSession = (session: LiveLocationSessionSource): LiveLocationWireSession => ({
  conversationId: session.conversationId,
  userId: session.userId,
  username: session.username,
  latitude: session.latitude,
  longitude: session.longitude,
  durationMinutes: session.durationMinutes,
  startedAtMs: session.startedAt.getTime(),
  expiresAtMs: session.expiresAt.getTime(),
  ...withDevice(session.device),
});

/**
 * LA PROJECTION D'UNE SOCKET : ses partages ENCORE VIVANTS, et rien d'autre
 * (#23855).
 *
 * Une entrée SURVIT à son terme dans la carte d'instance du handler, et c'est
 * voulu — c'est elle qui fait taire les `live-update` d'après. Mais le sac est
 * ce que la GRAPPE lit, et le rattrapage filtre déjà sur `expiresAtMs` : une
 * entrée éteinte y restait donc **sans aucun lecteur**, en portant sa dernière
 * latitude et sa dernière longitude jusqu'à la déconnexion du partageur — soit
 * jusqu'à huit heures — et en voyageant sur le pub/sub Redis à chaque
 * `fetchSockets` de grappe (`services/gateway/CLAUDE.md` § « Tout ce qu'une
 * socket porte VOYAGE »).
 *
 * Le filtre vit ICI, avec la projection qu'il borne, et non chez l'appelant :
 * c'est le même argument que celui de {@link toWireSession} — deux exemplaires
 * d'une règle de projection sont une jumelle divergente dont la dérive ne
 * rougit pas.
 */
export function liveWireSessionsOf<T extends LiveLocationSessionSource & { readonly socketId: string }>(
  sessions: Iterable<T>,
  socketId: string,
  now: Date,
): readonly LiveLocationWireSession[] {
  return [...sessions]
    .filter(session => session.socketId === socketId && now < session.expiresAt)
    .map(toWireSession);
}

/**
 * Une socket dont on LIT le registre : locale ou distante.
 *
 * **`data` est REQUIS, et `unknown` ne le rend pas facultatif** — même raison
 * que son jumeau du regard : un port qui le déclarerait optionnel laisserait un
 * double l'omettre, l'omission rendrait « aucun partage ici », donc un
 * rattrapage vide, donc un témoin VERT sur une garde inerte.
 */
export type LiveLocationSocket = { readonly id: string; readonly data: unknown };

/** La surface d'`io` que ce module exige, et rien de plus. */
export type LiveLocationIO = {
  in(room: string): { fetchSockets(): Promise<readonly LiveLocationSocket[]> };
};

/** Une socket dont on ÉCRIT le registre — donc locale, donc mutable. */
export type LiveLocationCarrier = { readonly id: string; data?: unknown };

/** Une socket dont on LIT le sac, sans rien exiger de plus. */
export type LiveLocationBagHolder = { readonly data: unknown };

const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

/**
 * Une entrée venue d'un AUTRE nœud a traversé `JSON.parse` : rien ne garantit
 * sa forme. Une entrée qui ne la porte pas est JETÉE, pas réparée — on sert
 * moins, jamais quelque chose d'inventé.
 *
 * `username` est le seul champ dont le vide est ADMIS : il n'est qu'un libellé,
 * et le refuser retirerait une épingle vivante pour un défaut d'affichage.
 */
function asWireSession(entry: unknown): LiveLocationWireSession | null {
  if (entry === null || typeof entry !== 'object') return null;
  const candidate = entry as Record<string, unknown>;
  if (!isNonEmptyString(candidate.conversationId)) return null;
  if (!isNonEmptyString(candidate.userId)) return null;
  if (typeof candidate.username !== 'string') return null;
  if (!isFiniteNumber(candidate.latitude) || !isFiniteNumber(candidate.longitude)) return null;
  if (!isFiniteNumber(candidate.durationMinutes)) return null;
  if (!isFiniteNumber(candidate.startedAtMs) || !isFiniteNumber(candidate.expiresAtMs)) return null;
  return {
    conversationId: candidate.conversationId,
    userId: candidate.userId,
    username: candidate.username,
    latitude: candidate.latitude,
    longitude: candidate.longitude,
    durationMinutes: candidate.durationMinutes,
    startedAtMs: candidate.startedAtMs,
    expiresAtMs: candidate.expiresAtMs,
    // #23812 — l'état RE-JUGÉ à l'arrivée : un pair d'une version antérieure
    // ou fautive ne fait pas voyager un pourcent exact ni une clé inconnue, et
    // un état invalide retire l'état, jamais l'épingle.
    ...withDevice(servedLiveDeviceState(candidate.device)),
  };
}

/** Les partages que CETTE socket héberge, tels que son sac les porte. */
export function readLiveLocationSessions(
  socket: LiveLocationBagHolder | LiveLocationCarrier | undefined,
): readonly LiveLocationWireSession[] {
  const bag = socket?.data as Record<string, unknown> | undefined;
  const stored = bag?.[SOCKET_LIVE_LOCATION];
  // Un sac venu d'un AUTRE nœud a traversé `JSON.parse` : un non-tableau se lit
  // « je ne sais pas », jamais « il y en a ».
  if (!Array.isArray(stored)) return [];
  return stored.map(asWireSession).filter((entry): entry is LiveLocationWireSession => entry !== null);
}

/**
 * CETTE socket héberge exactement ces partages. **Idempotent, et ABSOLU** —
 * l'appelant republie l'ensemble dérivé de son registre plutôt que d'y ajouter
 * ou d'en retirer une entrée : une republication complète ne peut pas DÉRIVER
 * de la carte qui fait foi, là où une suite d'additions et de retraits le peut.
 */
export function writeLiveLocationSessions(
  socket: LiveLocationCarrier,
  sessions: readonly LiveLocationWireSession[],
): void {
  const bag = (socket.data ?? {}) as Record<string, unknown>;
  if (sessions.length === 0) delete bag[SOCKET_LIVE_LOCATION];
  else bag[SOCKET_LIVE_LOCATION] = sessions.map(session => ({ ...session }));
  socket.data = bag;
}

/**
 * L'échéance de la lecture de ce module.
 *
 * Même raison et même valeur que ses deux jumelles, et **redéclarée plutôt
 * qu'importée** : trois lectures répondent à trois questions, et rien ne
 * garantit qu'elles doivent toujours s'accorder sur leur patience. Leur égalité
 * d'aujourd'hui est une coïncidence de mesure, pas un invariant.
 *
 * Une seconde est très au-dessus de tout ce que le relevé de #21082 a mesuré
 * (924 µs au pire, à deux nœuds et 200 sockets), et elle plafonne au passage le
 * `requestsTimeout` de 5 s que l'adaptateur appliquerait à l'étape suivante.
 */
export const LIVE_LOCATION_READ_DEADLINE_MS = 1_000;

/**
 * Ce que la lecture des partages d'une room rend, en DEUX phrases et non une.
 *
 * `[]` ne pouvait pas distinguer « aucun partage en cours » (une affirmation) de
 * « je n'ai rien lu » (une panne), et l'appelant n'arbitre pas les deux pareil.
 */
export type ClusterLiveLocations =
  | { readonly kind: 'sessions'; readonly sessions: readonly LiveLocationWireSession[] }
  | { readonly kind: 'unproven'; readonly cause: 'fetch-failed' | 'fetch-timeout' };

/**
 * QUELS partages sont hébergés pour `conversationId`, sur toute la grappe.
 *
 * Ne lève pas, et ne PEND pas.
 *
 * **La liste est une INCLUSION**, comme celle du regard et à l'inverse de
 * l'EXCLUSION de `conversationRoomOccupantKeys` : une entrée qu'on ne sait pas
 * lire est une épingle qui ne s'allume pas, jamais une position qui part à
 * quelqu'un. D'où une entrée malformée JETÉE plutôt qu'un `unproven` — jeter
 * l'instantané entier pour une entrée douteuse priverait l'arrivant de tous les
 * partages du fil.
 *
 * **Le filtre de VIVACITÉ n'est pas ici, et c'est délibéré** : il demande une
 * horloge, et l'horloge de ce handler est injectable (son en-tête dit ce que
 * cinq `new Date()` en direct avaient coûté). Un module qui lirait l'heure
 * murale rendrait trois chemins de fin de vie inobservables sous horloge
 * contrôlée — exactement le défaut que ce handler a déjà payé.
 */
export async function clusterLiveLocationsOf(input: {
  readonly io: LiveLocationIO;
  readonly conversationId: string;
  readonly onError: (error: unknown) => void;
  /** L'échéance, paramétrable pour qu'un témoin l'ATTEIGNE sans attendre 1 s. */
  readonly deadlineMs?: number;
  readonly onDeadline?: () => void;
}): Promise<ClusterLiveLocations> {
  const outcome = await readRoomSockets<LiveLocationSocket>({
    io: input.io,
    room: ROOMS.conversation(input.conversationId),
    deadlineMs: input.deadlineMs ?? LIVE_LOCATION_READ_DEADLINE_MS,
    onError: input.onError,
    onDeadline: input.onDeadline,
  });
  if (outcome.kind === 'unproven') return outcome;

  const sessions: LiveLocationWireSession[] = [];
  for (const socket of outcome.sockets) {
    for (const session of readLiveLocationSessions(socket)) {
      if (session.conversationId !== input.conversationId) continue;
      sessions.push(session);
    }
  }
  return { kind: 'sessions', sessions };
}
