/**
 * **LES SPECTATEURS DE LA ROOM D'UN POST QU'UN BLOCAGE SÉPARE D'UN COMPAGNON**
 * (#20779, suivi de #20711).
 *
 * #20711 sert à chaque lecteur séparé d'un COMPAGNON du post (`repostOf`,
 * l'aperçu des commentaires) une charge amputée de ce seul compagnon. Il le
 * fait en excluant ces lecteurs de la charge commune — par `except` sur leur
 * room `user:`, qui porte sur TOUTES les adresses de l'émission,
 * la room du post comprise — puis en servant à chacun la sienne.
 *
 * **Cette seconde moitié n'itère que `recipients`**, seule liste énumérable.
 * Un spectateur présent dans la room du post SANS être dans l'audience sortait
 * donc de la charge commune sans en recevoir aucune autre : zéro livraison.
 * La room du post est la seule adresse d'une diffusion de contenu qui ne
 * s'énumère pas autrement — d'où ce module, et d'où son coût.
 *
 * ─── LE COÛT, MESURÉ (critère de fin de #20779) ──────────────────────────
 *
 * Banc : `socket.io` 4.8.4 + `@socket.io/redis-adapter` 8.3.0 (les versions du
 * dépôt), 200 appels par ligne, commandes Redis comptées sur le client `pub`.
 *
 * **Le coût a DEUX termes, et le premier relevé n'avait mesuré que le petit**
 * (#20814 B3). L'ALLER-RETOUR est indépendant du nombre de sockets ; le TRAVAIL
 * ne l'est pas.
 *
 * | adaptateur | aller-retour | commandes Redis / appel |
 * |---|---|---|
 * | mémoire (défaut) | 2–6 µs | 0 |
 * | Redis, **1 nœud** | 63–71 µs | **1** (`PUBSUB NUMSUB`) |
 * | Redis, **2 nœuds** | 313–477 µs | 1 + publish + attente des réponses |
 *
 * La production attache l'adaptateur Redis (`docker-compose.prod.yml` pose
 * `REDIS_URL`) avec UNE réplique : `fetchSockets()` y fait sa lecture locale,
 * un `serverCount()`, voit `numSub <= 1` et s'arrête.
 *
 * **Le terme DOMINANT est le balayage**, et il dépend de la room :
 * `fetchSockets` parcourt tous ses sockets (O(N),
 * `socket.io-adapter/in-memory-adapter.js`), puis ce module les apparie aux
 * lecteurs séparés. Mesuré par l'audit de #20779, avec UN seul lecteur séparé
 * et la boucle d'avant (toujours `socket.rooms`) :
 *
 * | room | boucle d'avant | boucle qui prend le plus petit |
 * |---|---|---|
 * | 500 sockets × 44 rooms | 753 µs | 200 µs |
 * | 2 000 × 124 | 2 544 µs | 247 µs |
 * | 5 000 × 204 | **12 375 µs** | 1 724 µs |
 *
 * Soit **35× à 175× le « ~70 µs » publié par #20779**, dont le banc tenait dans
 * 1 à 25 sockets — deux à trois ordres de grandeur sous une room de post
 * public. {@link lecteursSeparesDe} prend désormais le plus petit des deux
 * ensembles par socket.
 *
 * > **Un banc qui mesure la DÉPENDANCE ne mesure pas le DÉPÔT.** Les trois
 * > lignes Redis ci-dessus étaient exactes et vérifiées dans la source de
 * > l'adaptateur ; elles décrivaient le terme qui ne domine pas. Devant une
 * > table de coût, demander **ce qui CROÎT**, pas ce qui a été chronométré.
 *
 * **Au-delà d'un nœud, le coût change de nature** : l'adaptateur publie une
 * requête, attend les `numSub - 1` réponses — chacune portant le `handshake`
 * complet de chaque socket de la room — et **REJETTE** après `requestsTimeout`
 * (5 000 ms par défaut, non configuré). Le lot qui ajoutera une seconde
 * passerelle (#9232, cf. #20780) doit relire ce paragraphe : la garde ci-dessous
 * tient le rejet, elle ne tient pas la latence.
 *
 * ─── CE QUE CE MODULE REFUSE DE FAIRE, ET POURQUOI ───────────────────────
 *
 * Il ne rend JAMAIS un lecteur que l'axe de l'AUTEUR sépare (#20430). Lui
 * servir sa charge amputée des compagnons lui livrerait le POST, que le blocage
 * de l'auteur lui refuse : la forme exacte ouvrirait une fuite plus grave que
 * celle qu'elle répare. `closedRooms` porte cette soustraction, et elle est la
 * raison d'être du paramètre — pas un raffinement.
 *
 * Il ne rend JAMAIS un lecteur DÉJÀ servi (l'audience, l'auteur). Tout
 * utilisateur connecté se tient dans sa propre `ROOMS.feed(soi)`
 * (`feed:subscribe`), donc la boucle de #20711 l'a déjà atteint ; le servir une
 * seconde fois à sa socket livrerait DEUX `post:updated` pour une édition, la
 * forme exacte du défaut que `emitToUserFeedAndPostRoom` existe pour empêcher.
 */
import { ROOMS } from '@meeshy/shared/types/socketio-events';
import { enhancedLogger } from '../../utils/logger-enhanced';

const logger = enhancedLogger.child({ module: 'SeparatedCompanionSpectators' });

/**
 * Le préfixe se DÉRIVE de `ROOMS.user`, il ne se recopie pas : une room
 * personnelle d'invité porte un `Participant.id` et non un `User.id`, et le
 * jour où le format change, un préfixe littéral mentirait en silence.
 */
const PREFIXE_ROOM_PERSONNELLE = ROOMS.user('');

/**
 * Le préfixe de la room de FIL, dérivé lui aussi — il sert à répondre « cette
 * socket-ci est-elle atteinte par la boucle de #20711 ? », et c'est la
 * correction de #20814 B1.
 */
const PREFIXE_ROOM_DE_FIL = ROOMS.feed('');

/** Un socket de la room du post, tel que `fetchSockets()` le rend. */
export type PostRoomSocket = {
  readonly id: string;
  readonly rooms: ReadonlySet<string>;
};

/**
 * La surface d'`io` que ce module exige, et rien de plus. Le `MeeshyIOServer`
 * de production la satisfait structurellement — c'est `tsc` au site d'appel qui
 * le prouve, jamais un cast.
 */
export type PostRoomSpectatorsIO = {
  in(room: string): { fetchSockets(): Promise<readonly PostRoomSocket[]> };
};

/** Une socket à servir, et le lecteur dont elle porte la séparation. */
export type SeparatedSpectator = {
  readonly socketId: string;
  readonly readerId: string;
};

export type SeparatedCompanionSpectatorsInput = {
  readonly io: PostRoomSpectatorsIO;
  /**
   * L'identifiant du post. **Le module compose SA propre adresse**
   * (`ROOMS.post(postId)`), et c'est #20814 B2 : tant qu'il recevait la room
   * déjà composée, ses deux seules occurrences de `ROOMS.post(` étaient des
   * doc-comments — l'entrée de ce fichier au cliquet de la room du post était
   * tenue par de la PROSE, et reformuler deux commentaires la faisait tomber.
   * La composition a lieu APRÈS le court-circuit, donc le cas nominal ne la
   * paie pas (#20814 N5).
   */
  readonly postId: string;
  /** Les lecteurs qu'un blocage sépare d'un compagnon (`companions.keys()`). */
  readonly separatedFromCompanion: ReadonlySet<string>;
  /**
   * L'audience, telle que la boucle par lecteur l'a déjà servie sur les feed
   * rooms. **Passée TELLE QUELLE**, et c'est la forme qui rend vraie la phrase
   * du court-circuit : l'appelant la tient déjà, donc il ne la copie pas, et
   * l'ensemble ne se construit qu'APRÈS le court-circuit du cas nominal. La
   * forme d'avant (`alreadyServed: [...recipients, authorId]`) composait un
   * tableau chez l'appelant, AVANT le court-circuit, et faisait de « le cas
   * nominal n'alloue rien » une affirmation fausse d'un spread.
   */
  readonly audience: readonly string[];
  /**
   * L'AUTEUR, nommé à part de l'audience parce qu'il en sort pour une autre
   * raison : son écho part TOUJOURS sur sa feed room (exemption écrite de
   * #20430), et non parce qu'une boucle l'a servi.
   */
  readonly authorId: string;
  /** Les rooms `user:` que l'axe de l'AUTEUR exclut : elles ne reçoivent RIEN. */
  readonly closedRooms: readonly string[];
};

/**
 * **CE QUE « DÉJÀ SERVI » VEUT DIRE, ET POURQUOI ÇA SE LIT SUR LA SOCKET**
 * (#20814 B1).
 *
 * #20779 soustrayait l'audience ENTIÈRE sur cette phrase : « tout utilisateur
 * connecté se tient dans sa propre `ROOMS.feed(soi)`, donc la boucle de #20711
 * l'a déjà atteint ». **Elle est mesurée FAUSSE** : `feed:unsubscribe` existe
 * (`SocialEventsHandler.handleFeedUnsubscribe` → `socket.leave`), iOS et
 * Android l'émettent tous deux en quittant l'écran du fil, et le dépôt le
 * documente (`FeedViewModelTests`, « quitter le feed émet `feed:unsubscribe`
 * mais le socket reste connecté »).
 *
 * Un lecteur de l'audience qui a quitté le fil puis ouvert le détail du post
 * n'était donc atteint par AUCUNE des deux boucles — le symptôme même de
 * #20779, et sur une population PLUS GRANDE que celle qu'il servait : il faut
 * être ami de l'auteur, ce que le spectateur inconnu n'est pas.
 *
 * La question juste n'est pas « ce lecteur est-il dans l'audience ? » mais
 * **« CETTE socket est-elle dans la feed room qui la servirait ? »** — et la
 * socket porte ses rooms, donc la réponse est déjà en main.
 *
 * > **Une prémisse sur le COMPORTEMENT CLIENT se vérifie dans le client.**
 * > « Tout connecté est dans sa feed room » décrivait ce que `feed:subscribe`
 * > FAIT, sans chercher son jumeau — et le jumeau d'un `subscribe` porte son
 * > nom.
 *
 * L'AUTEUR, lui, sort INCONDITIONNELLEMENT : son écho part toujours sur sa feed
 * room, exemption écrite de #20430, et non parce qu'une boucle l'a servi.
 */
function dejaAtteintSurCetteSocket(
  readerId: string,
  socket: PostRoomSocket,
  dansLAudience: ReadonlySet<string>,
): boolean {
  return dansLAudience.has(readerId) && socket.rooms.has(`${PREFIXE_ROOM_DE_FIL}${readerId}`);
}

/**
 * Les lecteurs séparés que CETTE socket porte, en parcourant **le plus petit**
 * des deux ensembles (#20814 B3).
 *
 * La première rédaction parcourait toujours `socket.rooms`, et un socket porte
 * **une room `conversation:<id>` par participation vivante, SANS PLAFOND**
 * (`join-user-conversations.ts` n'a aucun `take`). Mesuré par l'audit : 0,75 ms
 * à 500 sockets, 2,5 ms à 2 000, **12,4 ms à 5 000** — 35× à 175× le coût que
 * le lot publiait, synchrone sur la boucle d'événements, à chaque édition.
 *
 * Les deux ensembles peuvent être grands pour des raisons INDÉPENDANTES : les
 * rooms d'un socket suivent ses conversations, `apart` suit les blocages de la
 * plateforme autour des compagnons du post. Aucun n'est « le petit » par
 * nature, d'où le choix PAR SOCKET, sur deux lectures de `.size` en O(1).
 */
function lecteursSeparesDe(
  socket: PostRoomSocket,
  separatedFromCompanion: ReadonlySet<string>,
): readonly string[] {
  if (separatedFromCompanion.size <= socket.rooms.size) {
    return [...separatedFromCompanion].filter((id) => socket.rooms.has(`${PREFIXE_ROOM_PERSONNELLE}${id}`));
  }
  const trouves: string[] = [];
  for (const room of socket.rooms) {
    if (!room.startsWith(PREFIXE_ROOM_PERSONNELLE)) continue;
    const readerId = room.slice(PREFIXE_ROOM_PERSONNELLE.length);
    if (separatedFromCompanion.has(readerId)) trouves.push(readerId);
  }
  return trouves;
}

/**
 * Rend les sockets de la room du post à servir À PART, une entrée par socket —
 * un lecteur à deux appareils dans la room reçoit sa charge sur les deux, et
 * seulement sur ceux qui regardent.
 *
 * Rend `[]` sans rien énumérer quand personne n'est séparé d'un compagnon : le
 * cas nominal ne paie pas l'aller-retour. Rend `[]` aussi quand l'énumération
 * ÉCHOUE — le repli est l'état d'avant ce lot (le spectateur hors audience ne
 * reçoit rien), donc une perte de direct, jamais une fuite.
 *
 * **Ce court-circuit n'a qu'UN propriétaire, et c'est une correction mesurée.**
 * Son corollaire de forme est dans {@link SeparatedCompanionSpectatorsInput} :
 * les entrées sont celles que l'appelant TIENT DÉJÀ, sans composition, sans quoi
 * le cas nominal paierait chez l'appelant ce que ce court-circuit lui épargne
 * ici — une phrase vraie du module et fausse du chemin.
 *
 * Il a d'abord été écrit DEUX fois — ici, et dans la condition d'appel de
 * `emitPostToAudience`. Mutée, la seconde couche laissait **131 témoins verts** :
 * deux couches mutuellement redondantes dont aucune n'était tenue, exactement la
 * forme que l'audit adversarial de #20711 a relevée (« une défense en profondeur
 * dont aucune couche n'est tenue perd une couche en silence »). La redondance est
 * retirée plutôt que doublée d'un témoin : le site d'appel ne décide plus que de
 * ce que lui seul sait — la room du post est-elle adressée ? — et ce module
 * décide seul s'il y a quelque chose à énumérer.
 */
export async function separatedCompanionSpectators(
  input: SeparatedCompanionSpectatorsInput,
): Promise<readonly SeparatedSpectator[]> {
  if (input.separatedFromCompanion.size === 0) return [];

  /* #20814 N3 — le `try` couvre TOUT ce qui touche la réponse de l'adaptateur,
     pas seulement l'appel. La première rédaction n'entourait que `fetchSockets`,
     en affirmant « l'échec retombe sur l'état d'avant » : une réponse malformée
     (`sockets` non itérable, `socket.rooms` absent) aurait levé HORS du `catch`
     et remonté en rejet de `emitPostToAudience`. Aucun appelant ne tombait —
     les six de production portent un `.catch` — mais l'affirmation était plus
     large que la garde. */
  try {
    const sockets = await input.io.in(ROOMS.post(input.postId)).fetchSockets();
    const dansLAudience = new Set(input.audience);
    const fermees = new Set(input.closedRooms);
    const aServir: SeparatedSpectator[] = [];
    for (const socket of sockets) {
      for (const readerId of lecteursSeparesDe(socket, input.separatedFromCompanion)) {
        if (fermees.has(`${PREFIXE_ROOM_PERSONNELLE}${readerId}`)) continue;
        if (readerId === input.authorId) continue;
        if (dejaAtteintSurCetteSocket(readerId, socket, dansLAudience)) continue;
        aServir.push({ socketId: socket.id, readerId });
      }
    }
    return aServir;
  } catch (err) {
    logger.warn('Énumération de la room du post impossible — aucun spectateur séparé servi', {
      postId: input.postId,
      err,
    });
    return [];
  }
}
