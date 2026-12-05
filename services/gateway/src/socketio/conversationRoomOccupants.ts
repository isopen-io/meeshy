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
 * la portée qui lui manquait.
 *
 * **Elle est plus petite OU ÉGALE à `connectedUsers`, pas strictement plus
 * petite, et le cas d'égalité est le plus chaud du produit** (constat C2 de
 * l'audit adversarial, qui a mesuré faux la première rédaction) :
 * `ensureGlobalConversationMembership` fait de CHAQUE compte un participant du
 * salon `meeshy`, et `joinUserConversations` joint ses rooms à
 * l'authentification — donc `conversation:<global>` contient à peu près toutes
 * les sockets de la grappe. Sur ce salon, la propriété de #20990 ne tient que
 * par coïncidence (l'appartenance y EST la population), et à deux nœuds chaque
 * frappe y publie un `REMOTE_FETCH` dont chaque pair répond avec le `handshake`
 * complet de chacune de ses sockets. La table de coût ci-dessous s'arrête à
 * 200 sockets : elle ne dimensionne PAS ce salon. Suivi : #21124.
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
  | {
      readonly kind: 'unproven';
      readonly cause: 'fetch-failed' | 'fetch-timeout' | 'socket-without-personal-room';
    };

/**
 * ─── LA PORTÉE DE `'keys'` : COMPLÈTE À UN NŒUD, BEST-EFFORT AU-DELÀ (#21125) ──
 *
 * Les trois causes d'`'unproven'` ci-dessus **épuisent ce que l'adaptateur
 * SIGNALE, pas ce qu'il peut rendre de FAUX.** Un `'keys'` n'est donc pas un
 * oracle de vérité de grappe, et c'est à écrire plutôt qu'à sous-entendre : un
 * invariant annoncé plus fort qu'il n'est vaut moins que pas d'invariant
 * (#16800).
 *
 * Deux fenêtres de `@socket.io/redis-adapter` rendent une lecture **faussement
 * complète**, sans rejet, sans échéance et sans socket orpheline — donc
 * invisibles aux trois causes. Vérifiées dans la version INSTALLÉE (8.3.0,
 * `dist/index.js`) :
 *
 * **(a) `serverCount()` est lu AVANT la publication de la requête.**
 *
 * ```js
 * const numSub = await this.serverCount();     // ← ici
 * if (numSub <= 1) { return localSockets; }
 * this.requests.set(requestId, { numSub, msgCount: 1, sockets: localSockets });
 * this.pubClient.publish(this.requestChannel, request);   // ← et seulement ici
 * ```
 *
 * `numSub` est figé et n'est **jamais relu** quand les réponses arrivent. Un
 * nœud qui (re)souscrit au canal de requête dans cette fenêtre répond après que
 * `msgCount === numSub` a déjà résolu la promesse : ses occupants manquent du
 * résultat. Or sa souscription de DIFFUSION part dans le même pipeline — donc
 * il reçoit bien la frappe. Déclencheur réaliste : un hoquet Redis pendant
 * lequel les nœuds se reconnectent à quelques millisecondes d'écart.
 *
 * **(b) `msgCount` est incrémenté AVANT la validation de forme.**
 *
 * ```js
 * request.msgCount++;
 * // ignore if response does not contain 'sockets' key
 * if (!response.sockets || !Array.isArray(response.sockets)) return;
 * ```
 *
 * Une réponse sans tableau `sockets` compte donc comme « répondu », et la
 * promesse résout en silence, ce nœud manquant.
 *
 * ─── CE QUI NE LES FERME PAS, MESURÉ ─────────────────────────────────────────
 *
 * | piste | verdict |
 * |---|---|
 * | monter de version | **impossible** — 8.3.0 est la DERNIÈRE version publiée (`npm view @socket.io/redis-adapter versions`, `time.modified` 2024-03-13) |
 * | attendre un correctif amont | **pas disponible** — la branche `main` du dépôt amont porte les DEUX comportements à l'identique (lu le 2026-12-04 sur `lib/index.ts`) |
 * | relire `numSub` APRÈS les réponses | **hors de portée d'un appelant** : `numSub` vit dans l'état privé de la requête de l'adaptateur |
 * | valider la forme de chaque réponse | **hors de portée d'un appelant** : l'adaptateur jette la réponse malformée et résout sans rien dire — aucune enveloppe ne peut la voir |
 * | comparer `serverCount()` avant et après NOTRE appel | **NARROWING, pas une fermeture** : détecte un changement de population, pas un nœud qui souscrit puis se retire dans la fenêtre (le compte y revient égal). Coûterait deux `PUBSUB NUMSUB` de plus par frappe pour un verdict qui resterait non concluant |
 *
 * **Aucune forme accessible à ce module ne les ferme.** La seule qui les
 * fermerait est un correctif AMONT (ou un fork) : c'est **#21507**, avec ses
 * deux chemins arbitrés et son critère de fin. La fenêtre (b) y est un
 * correctif d'une ligne sans changement de contrat ; la fenêtre (a) change la
 * sémantique de `fetchSockets` et se discute.
 *
 * ─── ÉTAT : LATENT, ET POURQUOI ──────────────────────────────────────────────
 *
 * À un nœud, `numSub <= 1` arrête l'adaptateur avant toute publication : la
 * lecture est LOCALE, et la lecture locale EST la vérité. **Aucune des deux
 * fenêtres n'est atteignable**, et la production ne fait tourner qu'une
 * passerelle. Les deux s'ouvrent le jour où #9232 monte la seconde — c'est à
 * cette date que ce paragraphe devient une dette, pas avant.
 */

/**
 * L'ÉCHÉANCE de la lecture — et sans elle, le fail-closed ne s'arme JAMAIS
 * quand Redis est indisponible (constat C1 de l'audit adversarial du lot).
 *
 * `fetchSockets()` de l'adaptateur attend `serverCount()` — un `PUBSUB NUMSUB`
 * sur le client pub — **avant** d'armer son propre `requestsTimeout`. Et ce
 * client est posé avec `maxRetriesPerRequest: null` (`redis-adapter.ts`) : avec
 * la file hors-ligne d'ioredis, une commande émise connexion coupée est mise en
 * file INDÉFINIMENT. Elle ne rejette pas, donc le `try/catch` ne la voit pas,
 * donc la promesse ne settle pas.
 *
 * **Mesuré** sur un vrai `redis-server` tué en cours de route, avec les options
 * exactes de la production : la commande est encore `pending` à 14 s. Les
 * conséquences, pendant toute la coupure, ne sont pas une frappe perdue :
 *
 * - `handleTypingStart` / `handleTypingStop` restent EN VOL ;
 * - `handleSocketDisconnecting` bloque **dans son `try`**, donc son `finally`
 *   ne tourne jamais — et ce `finally` porte sa propre raison : « a skipped
 *   delete leaks the socket's activeTypers entry (memory) while peers keep a
 *   phantom "typing…" indicator for a user who has left ». Les deux pertes
 *   qu'il existe pour empêcher sont exactement ce qu'on obtient.
 *
 * **Avant ce lot, le chemin de frappe ne touchait AUCUN Redis** : c'est ce lot
 * qui l'y met, donc c'est à lui de borner. Une seconde est très au-dessus de
 * tout ce qui a été mesuré (924 µs au pire, à deux nœuds et 200 sockets), très
 * en-dessous du filet de 15 s des trois clients, et elle plafonne au passage le
 * `requestsTimeout` de 5 s que l'adaptateur appliquerait à l'étape SUIVANTE.
 *
 * > **Un verdict fail-closed ne couvre que les issues qu'une promesse a.** La
 * > question à poser à toute garde bâtie sur un `try/catch` n'est pas « que
 * > fait-on d'une panne ? » mais **« cette panne se PRÉSENTE-t-elle comme un
 * > rejet ? »** — une attente infinie n'est ni un succès ni un échec, et c'est
 * > le seul des trois états qu'aucun `catch` ne nomme.
 */
export const OCCUPANT_READ_DEADLINE_MS = 1_000;

const PREFIXE_ROOM_PERSONNELLE = ROOMS.user('');

/**
 * La clé personnelle d'une socket, ou un verdict d'AMBIGUÏTÉ.
 *
 * Rend `null` pour AUCUNE room personnelle, et `'ambiguous'` pour DEUX — un cas
 * qu'aucun chemin du dépôt ne produit aujourd'hui (`admitSocketIdentity`,
 * #20826, réclame l'identité synchroniquement avant toute jonction ;
 * `join-personal-rooms.ts` est le seul site qui joigne une room `user:`, et il
 * en joint UNE ; rien ne quitte jamais une room `user:`). Son déterminisme est
 * donc une CONSÉQUENCE de #20826, pas une propriété de cette fonction — et une
 * conséquence non assertée est exactement ce qu'un lot voisin peut retirer sans
 * le savoir (constat de l'audit adversarial).
 *
 * La première rédaction prenait la PREMIÈRE room trouvée dans un `Set` : devant
 * deux candidates elle en aurait choisi une **en silence**, sous un ordre
 * d'itération qui n'est pas un contrat. Une exclusion composée sur la mauvaise
 * des deux identités est une fuite ; un verdict l'empêche.
 */
const personalRoomKeyOf = (socket: ConversationRoomSocket): string | null | 'ambiguous' => {
  let found: string | null = null;
  for (const room of socket.rooms) {
    if (!room.startsWith(PREFIXE_ROOM_PERSONNELLE)) continue;
    if (found !== null) return 'ambiguous';
    found = room.slice(PREFIXE_ROOM_PERSONNELLE.length);
  }
  return found;
};

/**
 * Les clés personnelles des occupants de `ROOMS.conversation(conversationId)`,
 * sur toute la grappe.
 *
 * Ne lève pas, et ne PEND pas : une lecture tombée ou trop lente rend
 * `'unproven'`, soit « je n'ai rien prouvé » — jamais « il n'y a personne ».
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
  /** L'échéance, paramétrable pour qu'un témoin l'ATTEIGNE sans attendre 1 s. */
  readonly deadlineMs?: number;
  readonly onDeadline?: () => void;
}): Promise<ConversationRoomOccupants> {
  // La lecture est enveloppée de façon à NE JAMAIS REJETER avant d'entrer dans
  // la course : une promesse abandonnée par `Promise.race` qui rejette plus
  // tard est un rejet SANS écouteur, ce qui termine le process sous le
  // `--unhandled-rejections=throw` par défaut de Node 22 (§ Critical Gotchas
  // du `CLAUDE.md` : « `void p` exige TOUJOURS `p.catch(...)` » — ici c'est la
  // course qui détache, et la règle est la même).
  // Le discriminant est une CHAÎNE, pas un booléen : la passerelle compile en
  // `strict: false`, où le rétrécissement sur un littéral booléen ne tient pas
  // (`tsc` a refusé la première rédaction, `TS2339` sur `.error`).
  type ReadOutcome =
    | { readonly tag: 'read'; readonly sockets: readonly ConversationRoomSocket[] }
    | { readonly tag: 'failed'; readonly error: unknown };
  const read: Promise<ReadOutcome> = input.io
    .in(ROOMS.conversation(input.conversationId))
    .fetchSockets()
    .then(
      (sockets): ReadOutcome => ({ tag: 'read', sockets }),
      (error): ReadOutcome => ({ tag: 'failed', error }),
    );

  let timer: ReturnType<typeof setTimeout> | undefined;
  const outcome = await Promise.race([
    read,
    new Promise<'deadline'>((resolve) => {
      timer = setTimeout(() => resolve('deadline'), input.deadlineMs ?? OCCUPANT_READ_DEADLINE_MS);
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
  const sockets = outcome.sockets;

  const keys = new Set<string>();
  for (const socket of sockets ?? []) {
    const key = personalRoomKeyOf(socket);
    // Les TROIS cas se rendent par le même verdict, et c'est juste : aucune
    // exclusion ne peut nommer une socket sans identité lisible, et une
    // identité AMBIGUË est pire qu'absente — on en choisirait une au hasard.
    if (key === null || key === '' || key === 'ambiguous') {
      input.onSocketWithoutPersonalRoom(socket.id);
      return { kind: 'unproven', cause: 'socket-without-personal-room' };
    }
    keys.add(key);
  }
  return { kind: 'keys', keys: [...keys] };
}
