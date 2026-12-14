import { z } from 'zod';

/**
 * **L'ARRÊT D'UN PARTAGE DE POSITION ATTEINT LE NŒUD QUI L'HÉBERGE, D'OÙ QU'IL
 * VIENNE** (#23711) — le pendant en ÉCRITURE de #23600, qui n'a porté que la
 * lecture.
 *
 * `LocationHandler.sessions` est une `Map` d'INSTANCE. Depuis #23600 elle est
 * MIROITÉE sur la grappe en lecture : un pair servi par n'importe quel nœud
 * voit les partages hébergés par les autres. Les trois fins de vie qui
 * n'arrivent PAS par la socket du partageur, elles, ne touchaient que la carte
 * du nœud qui reçoit le verbe :
 *
 * | fin de vie | qui la reçoit | ce qui survivait chez l'hôte |
 * |---|---|---|
 * | `location:live-stop` d'un SECOND appareil | le nœud de cet appareil | l'entrée, sa minuterie — et son rejeu aux arrivants de TOUS les nœuds depuis #23600 |
 * | la CLÔTURE du fil (`announceConversationClosed`) | le nœud qui sert la route | l'entrée, ET aucune rétractation n'est diffusée |
 * | la SORTIE d'un membre (`endConversationMembership`) | idem | idem |
 *
 * **LES CINQ ÉCRIVAINS DU REGISTRE, UN PAR UN** — l'énumération que #23711
 * exige, et les deux qui restent dehors portent leur raison :
 *
 * | écrivain | verdict |
 * |---|---|
 * | `handleSocketDisconnecting` | **correct par construction** : le socket mort EST local, il n'y a rien à relayer |
 * | `handleLiveLocationStop` | **COUVERT** — ordre `stopped` |
 * | `endSessionsForClosedConversation` | **COUVERT** — ordre `expire-conversation` |
 * | `endSessionsForDepartedMember` | **COUVERT** — ordre `expire-member` |
 * | `LiveLocationBlockCut.cutPair` | **COUVERT depuis #23722** — ordre `block-cut`, la QUATRIÈME forme. Elle ne ferme aucune session : ce qu'elle écrit est un FILTRE (`blockRelated`), elle nomme une PAIRE DE COMPTES sans conversation, et chaque nœud en dérive l'effet sur ses propres sessions et ses deux mémoires de pas. Elle ne porte aucune liste de blocage (#23600) |
 *
 * **La première est une OMISSION dont #23600 a élargi le rayon** : la
 * rétractation part bien à la room (l'adaptateur la fait traverser), donc les
 * clients retirent l'épingle ; ce qui reste est une entrée résiduelle que le
 * rattrapage rejoue — l'inverse exact du défaut que #23600 ferme.
 *
 * **Les deux autres sont PIRES, et elles ne sont pas dans le titre de #23711**
 * (son § « quatre autres écrivains » les nomme sans les mesurer) : la boucle
 * ne parcourt que la carte LOCALE, donc pour une session distante il ne part
 * AUCUN `location:live-stopped`. L'épingle reste plantée sur une position
 * réelle — dans un fil que les clients viennent de retirer de leur cache, ou
 * dans un groupe qui vient d'exclure le partageur — jusqu'au terme, c'est-à-
 * dire **jusqu'à huit heures**. C'est, mot pour mot, le coût que l'en-tête de
 * `LocationHandler` chiffre pour ses quatrième et cinquième fins de vie : à
 * deux nœuds, elles redeviennent inopérantes.
 *
 * **Ce que ce lot NE fait pas, et que son premier jet s'attribuait** : couper
 * le GPS du partageur. Mesuré sur les deux clients (#23727), aucun n'arrête son
 * partage sur `location:live-stopped` — Android n'en alimente que sa carte
 * d'épingles, iOS que sa liste. La rétractation retire l'épingle CHEZ LES
 * PAIRS, et c'est tout ce qu'elle a jamais fait.
 *
 * ─── POURQUOI UN CANAL, ET NON UNE CLÉ PARTAGÉE ─────────────────────────────
 *
 * #16800 a tranché, pour l'exclusion d'un lecteur, que l'adressage par
 * IDENTITÉ (une room par compte) battait un canal parce qu'il est « le seul
 * réellement sans état ». La question n'est pas la même ici. Là-bas elle était
 * « qui ne doit RIEN recevoir ? », et une room nomme un destinataire sans que
 * personne tienne de carte. Ici elle est **« quel nœud héberge cette session,
 * et comment lui dire de la fermer ? »** : la chose à atteindre n'est pas un
 * destinataire, c'est un REGISTRE. Aucun adressage par identité n'y répond.
 *
 * Et une clé partagée (sur le patron de `talkie:cut:<de>:<vers>`, le seul
 * exemplaire RÉEL du dépôt — `services/talkie/talkieCut.ts`) ne répond pas non
 * plus, pour la raison que #23600 a déjà instruite sur le registre lui-même :
 * **une clé qui survit au processus qui l'a écrite rejoue, à chaque arrivant,
 * la fin de vie que la feature existe pour couvrir.** Le talkie peut se le
 * permettre — une prise de parole vit deux minutes, et son `cut` ne fait que
 * TAIRE. Un ordre d'arrêt de position, lui, devrait vivre huit heures pour
 * couvrir le pire cas, et un ordre périmé relu par un nœud qui vient de
 * redémarrer tuerait un partage légitimement en cours (« une session INCONNUE
 * n'est jamais une session TERMINÉE », en-tête de `LocationHandler`).
 *
 * Reste donc le canal, et il a un précédent dans le dépôt :
 * `TalkieHandler.TALKIE_JOIN_RELAY` (`serverSideEmit`, adaptateur Redis).
 *
 * ─── CE QUE LE CANAL NE GARANTIT PAS, ÉCRIT PLUTÔT QUE SUPPOSÉ ──────────────
 *
 * `serverSideEmit` est un `publish` Redis : il ne persiste rien, il n'attend
 * personne, et un nœud injoignable à cet instant ne rattrapera pas l'ordre.
 * **Le recours est le TERME**, la même borne que #16800 et que l'omission de
 * #23600 : au pire on retombe sur le comportement d'avant ce lot. La
 * dégradation est donc MONOTONE — un canal muet (nœud unique, adaptateur en
 * mémoire, panne Redis) rend exactement ce que le dépôt fait aujourd'hui.
 *
 * ─── L'ORDRE NOMME UNE PAIRE, PAS UNE SOCKET ────────────────────────────────
 *
 * Il est DIFFUSÉ à tous les nœuds, et il ferme l'entrée `(fil, compte)` partout
 * où elle se trouve. C'est l'invariant du registre — « un compte ne partage
 * qu'une position par conversation » — qui rend cela correct, et non une
 * propriété du transport.
 *
 * Cet invariant est tenu PAR NŒUD, pas par la grappe : deux appareils d'un même
 * compte qui démarrent sur deux nœuds laissent deux entrées, et c'est le jumeau
 * de ce lot côté DÉPART. Il est mesuré et suivi (#23721), pas corrigé ici — et
 * l'ordre diffusé est précisément ce qui le répare du côté de l'arrêt. Sous
 * cette condition, les deux nœuds expirent et DIFFUSENT chacun : un pair reçoit
 * alors `location:live-stopped` deux fois. Sans dégât mesuré côté client (les
 * trois replis sont inertes sur un `userId` absent), mais « annoncer deux fois
 * la même fin » est ce que la forme `stopped` existe pour éviter, et c'est
 * nommé dans le suivi.
 *
 * ─── CE QUE LE CANAL EST, DIT SANS EUPHÉMISME ───────────────────────────────
 *
 * **Un BUS DE COMMANDES non authentifié.** L'ordre n'est ni signé ni rejugé
 * chez le récepteur : il est autoritaire par construction, et c'est assumé —
 * l'autorisation a été faite par le nœud qui a reçu le verbe, et la rejouer
 * ailleurs exigerait de relire une participation que l'hôte n'a pas forcément.
 *
 * La frontière de confiance est donc, en entier : **seul un processus
 * passerelle peut `PUBLISH` sur le canal de requêtes de l'adaptateur.** Avant
 * ce lot, un Redis compromis permettait de FORGER des diffusions ; après, il
 * permet aussi de MUTER l'état du serveur — éteindre n'importe quel partage de
 * n'importe quel compte, sur tous les nœuds. C'est le second exemplaire de
 * cette surface, pas le premier (`TALKIE_JOIN_RELAY` l'a ouverte), et la
 * prémisse qui la tient est #9232 : ni base, ni Redis, ni réseau partagés entre
 * environnements. **Écrite ici parce qu'une prémisse non écrite est exactement
 * ce que ce lot corrige par ailleurs.**
 */

/** L'événement ENTRE instances. Jamais émis par un client : aucun `socket.on` ne l'écoute. */
export const LIVE_LOCATION_STOP_RELAY = 'location:live-stop-order';

/**
 * L'ORDRE, en trois formes — une par producteur, parce que l'hôte ne doit pas
 * les traiter pareil et qu'un booléen « déjà annoncé ? » lui demanderait de
 * redériver ce que l'émetteur sait.
 *
 * | forme | le nœud émetteur a diffusé | l'hôte doit |
 * |---|---|---|
 * | `stopped` | `location:live-stopped` à la room (l'adaptateur la fait traverser) | FERMER l'entrée, EN SILENCE — rediffuser annoncerait deux fois la même fin |
 * | `expire-member` | RIEN : sa boucle n'a vu aucune session locale | avancer le terme **et** diffuser |
 * | `expire-conversation` | idem, pour tout le fil | idem, sur chaque entrée du fil |
 */
export type LiveLocationStopOrder =
  | { readonly kind: 'stopped'; readonly conversationId: string; readonly userId: string }
  | { readonly kind: 'expire-member'; readonly conversationId: string; readonly userId: string }
  | { readonly kind: 'expire-conversation'; readonly conversationId: string }
  | { readonly kind: 'block-cut'; readonly userA: string; readonly userB: string };

/**
 * ─── LA QUATRIÈME FORME : UNE COUPURE DE BLOCAGE (#23722) ───────────────────
 *
 * Elle ne ressemble à aucune des trois autres, et les quatre différences sont
 * la raison d'être de ce bloc.
 *
 * **1. Elle ne nomme pas un partage, elle nomme une PAIRE DE COMPTES**, sans
 * conversation. Un blocage est à l'échelle du dépôt (`getBlockRelatedUserIds`
 * n'a « aucune notion de conversation »), donc chaque nœud dérive l'effet sur
 * TOUTES ses sessions de la paire, dans les deux sens.
 *
 * **2. Elle ne ferme aucune session.** Ce qu'elle écrit est un FILTRE
 * D'ANNONCE — `blockRelated` — et le partage continue pour les autres membres
 * du fil. C'est pourquoi #23711 l'a statuée hors de son périmètre : « ce
 * qu'elle écrit n'est pas une fin de vie ».
 *
 * **3. Elle ne porte AUCUNE liste de blocage**, et c'est une contrainte, pas une
 * économie. #23600 a tranché que `blockRelated` ne voyage pas dans le registre
 * miroité — « le transporter mettrait sur le fil de la grappe la liste des
 * comptes qu'un utilisateur a bloqués ou qui l'ont bloqué, pour rien ». L'ordre
 * ne transporte donc que les deux identifiants **que la route connaît déjà**, et
 * chaque nœud en dérive ce qui le concerne. Un témoin l'assert sur les CLÉS de
 * la charge, pas seulement sur sa valeur.
 *
 * **4. C'est le premier effet dont la queue est ASYNCHRONE**, et le verrou
 * `applyingOrder` ci-dessous a été écrit en NOMMANT ce lot. Sa précondition —
 * « les trois effets sont synchrones » — ne tient plus telle quelle, et la
 * réponse n'est pas d'élargir le verrou : c'est que l'effet se scinde. Tout ce
 * que la coupure MUTE (les deux mémoires du pas, `blockRelated` de chaque
 * session) est synchrone et court sous le verrou ; ce qui reste — le retrait de
 * l'épingle chez le pair — est une DIFFUSION qui ne relaie rien, donc le verrou
 * n'a pas à la couvrir. `cutPairLocally` rend `void` pour cette raison : la
 * queue est détachée **avec son `.catch`** chez l'hôte (leçon 230, cliquet
 * `detached-promise-catch-sweep`).
 *
 * ─── CE QU'UN ANCIEN NŒUD EN FAIT, PENDANT UN DÉPLOIEMENT PROGRESSIF ────────
 *
 * Il ne connaît pas `block-cut`, donc `safeParse` échoue et l'ordre est JETÉ —
 * le chemin que ce module réserve déjà à un ordre malformé. Son comportement
 * est alors exactement celui d'avant ce lot : le filtre se ferme à son
 * rafraîchissement, une minute plus tard. **La dégradation est MONOTONE**, et
 * c'est ce qui permet d'ajouter la forme sans changer le NOM du canal — un
 * renommage rendrait, lui, les deux versions sourdes l'une à l'autre (#9223).
 */

/**
 * Les deux identifiants sont des chaînes OPAQUES et bornées, jamais un
 * `^[0-9a-fA-F]{24}$` comme chez son précédent du talkie. **La raison est le
 * `userId`, et elle seule** : c'est `SocketUser.id`, donc un `User.id` OU le
 * `Participant.id` d'un invité de lien — deux espaces de noms qu'aucun des
 * trois producteurs ne distingue (`row.userId ?? row.id`). `sessionKey` les
 * traite déjà comme opaques, en PRÉFIXANT par la longueur, « aucun caractère ne
 * pouvant être déclaré absent des deux ».
 *
 * **Et la seconde raison que ce module a d'abord écrite était INATTEIGNABLE**,
 * mesurée par l'audit adversarial du lot : « le fil peut s'appeler `meeshy`,
 * `normalizeConversationId` rendant l'identifiant tel quel » est vrai de cette
 * fonction et faux de ce canal. Le salon global EXISTE en base avec
 * `identifier: 'meeshy'`, donc il se RÉSOUT en ObjectId ; la chaîne brute ne
 * survit qu'à une résolution vide ou jetée, et dans ces deux cas
 * `_resolveParticipantId` interroge `Participant.conversationId`, colonne
 * `@db.ObjectId`, ce qui fait JETER Prisma — le `catch` du verbe rend alors la
 * main sans relayer. Aucune entrée du registre ne peut donc être clavetée par
 * un `conversationId` non-ObjectId. Le choix reste le bon par prudence ; sa
 * justification, non.
 *
 * > **Une raison INATTEIGNABLE coûte plus cher qu'une raison absente** : elle
 * > envoie le prochain lecteur protéger un cas qui n'existe pas, et elle masque
 * > celle qui porte vraiment la décision. Le dépôt le chiffre déjà d'une
 * > justification fausse ; une justification vraie *d'autre chose* est la même
 * > dépense.
 *
 * **La borne est 255 et non 128, alignée sur le VERBE qui alimente le canal** —
 * `SocketLocationLiveStopSchema.conversationId` est `.max(255)`. Une borne plus
 * étroite en aval n'aurait pas protégé : elle aurait fait JETER en silence, chez
 * le récepteur, un ordre que l'émetteur avait accepté.
 */
const identifier = z.string().min(1).max(255);
const stopOrderSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('stopped'), conversationId: identifier, userId: identifier }),
  z.object({ kind: z.literal('expire-member'), conversationId: identifier, userId: identifier }),
  z.object({ kind: z.literal('expire-conversation'), conversationId: identifier }),
  // Pas de `conversationId` : un blocage n'en a pas (cf. la quatrième forme).
  z.object({ kind: z.literal('block-cut'), userA: identifier, userB: identifier }),
]);

/**
 * Ce que l'hôte offre à un ordre reçu : les TROIS EFFETS LOCAUX, et rien qui
 * relaie.
 *
 * C'est la moitié qui empêche la boucle : les méthodes publiques du handler
 * (`endSessionsForClosedConversation`, `endSessionsForDepartedMember`) font
 * l'effet local PUIS relaient ; un ordre reçu n'atteint que l'effet.
 */
export type LiveLocationStopTarget = {
  /** L'entrée est retirée, sans aucune diffusion (`stopped`). */
  readonly closeSilently: (conversationId: string, userId: string) => void;
  /** Le terme est avancé à maintenant et la rétractation diffusée (`expire-member`). */
  readonly expireMember: (conversationId: string, userId: string) => void;
  /** Idem, sur chaque partage du fil (`expire-conversation`). */
  readonly expireConversation: (conversationId: string) => void;
  /**
   * Le FILTRE de la paire est posé sur les sessions de ce nœud, et l'épingle
   * retirée chez le pair (`block-cut`). Aucune session n'est fermée.
   *
   * Rend `void` et non `Promise<void>` **par contrat** : ce qu'elle MUTE doit
   * courir sous le verrou `applyingOrder`, donc synchroniquement, et sa queue de
   * diffusion est détachée par l'hôte. Rendre une promesse ici inviterait
   * `applyLiveLocationStopOrder` à l'attendre, ce qui étendrait le verrou à une
   * queue qui ne relaie rien — et supprimerait en silence un relais légitime
   * parti pendant ce temps (cf. le doc d'`applyingOrder`).
   */
  readonly cutPairLocally: (userA: string, userB: string) => void;
};

/**
 * Ce que l'adaptateur de Socket.IO offre entre instances — absent des doubles,
 * et MUET sans adaptateur de grappe (cf. `liveLocationInterServerOf`).
 */
export type LiveLocationInterServer = {
  serverSideEmit(event: string, payload: unknown): unknown;
  on(event: string, listener: (payload: unknown) => void): unknown;
  off(event: string, listener: (payload: unknown) => void): unknown;
};

const hasFunction = (candidate: object, name: string): boolean =>
  name in candidate && typeof (candidate as Record<string, unknown>)[name] === 'function';

/**
 * Le canal de CE serveur, ou `null`.
 *
 * **La forme de la surface ne suffit PAS à le décider**, et c'est la seule
 * subtilité de ce module. Un vrai `Server` porte toujours `serverSideEmit` —
 * même sans adaptateur de grappe, où `InMemoryAdapter.serverSideEmit` se
 * contente d'un `console.warn('this adapter does not support the
 * serverSideEmit() functionality')` (mesuré sur `socket.io-adapter@2.5.9`).
 * Une détection par la seule surface ferait donc écrire cette ligne à CHAQUE
 * arrêt de partage sur le déploiement d'aujourd'hui, qui est mono-nœud — un
 * avertissement qui nomme une fonctionnalité absente, sur un chemin où tout va
 * bien, c'est-à-dire exactement le bruit que le dépôt paie ailleurs en
 * diagnostics faux.
 *
 * Le discriminant est donc le FAIT, déclaré par le seul site qui le connaît :
 * `attachSocketIORedisAdapter` (`socketio/redis-adapter.ts`).
 */
export const liveLocationInterServerOf = (
  io: object,
  clusterAttached: (io: object) => boolean,
): LiveLocationInterServer | null =>
  clusterAttached(io) && hasFunction(io, 'serverSideEmit') && hasFunction(io, 'on') && hasFunction(io, 'off')
    ? (io as LiveLocationInterServer)
    : null;

/**
 * EST-ON EN TRAIN D'APPLIQUER UN ORDRE REÇU ?
 *
 * **Un ordre ne doit jamais engendrer un ordre, et la propriété ne peut pas
 * être laissée à la discipline du site d'appel : un relais placé par erreur
 * dans un EFFET au lieu d'au-DESSUS boucle SANS BORNE** — mesuré, en mutant ce
 * lot : la suite inter-nœuds ne rougit pas, elle PEND, et le processus part en
 * `publish` Redis jusqu'à la pile. Le non-écho de `serverSideEmit` (mesuré :
 * `if (request.uid === this.uid) return`) ne protège PAS de cela — il empêche
 * un nœud de se servir lui-même, pas deux nœuds de se renvoyer la balle.
 *
 * **Sa précondition est que les trois effets soient SYNCHRONES**, et ils le
 * sont (retrait d'une entrée, avance du terme, diffusion : aucun `await`). Le
 * jour où l'un devient asynchrone, ce verrou cesserait de couvrir sa queue
 * d'exécution **et** supprimerait en silence un relais légitime parti pendant
 * ce temps — c'est la seule façon dont cette garde peut nuire, et c'est pour
 * cela qu'elle est écrite ici plutôt que supposée.
 */
let applyingOrder = false;

/**
 * Diffuse l'ordre aux AUTRES nœuds. Ne lève pas, et n'attend personne : le
 * recours d'un ordre perdu est le terme (cf. l'en-tête).
 */
export function relayLiveLocationStop(
  interServer: LiveLocationInterServer | null,
  order: LiveLocationStopOrder,
  onError: (error: unknown) => void,
): void {
  if (!interServer || applyingOrder) return;
  try {
    interServer.serverSideEmit(LIVE_LOCATION_STOP_RELAY, order);
  } catch (error: unknown) {
    onError(error);
  }
}

/**
 * Applique un ordre REÇU — la charge a traversé la grappe, donc elle est
 * validée ici comme celle de son précédent du talkie, et un ordre malformé est
 * JETÉ, jamais réparé.
 *
 * Les trois effets sont des NO-OP chez un nœud qui n'héberge pas la session :
 * c'est structurel (le registre ne connaît pas la clé), pas une garde à poser.
 */
export function applyLiveLocationStopOrder(target: LiveLocationStopTarget, payload: unknown): void {
  const parsed = stopOrderSchema.safeParse(payload);
  if (!parsed.success) return;
  const order = parsed.data;
  // SAVE/RESTORE et non `= false` : sous imbrication, un `finally` INTERNE qui
  // remet `false` libérerait le verrou pendant que l'application EXTERNE court
  // encore.
  //
  // **Le candidat nommé est ARRIVÉ, et il n'a pas atteint l'imbrication**
  // (#23722). La coupure de blocage est bien « un effet dont chaque nœud dérive
  // l'effet », mais elle ne relaie RIEN : elle MUTE sous ce verrou, puis détache
  // une diffusion. Le save/restore reste donc le bon choix sans avoir encore été
  // exercé par une imbrication — et la précondition « les quatre effets sont
  // synchrones » TIENT, parce que `cutPairLocally` rend `void` par contrat.
  const wasApplying = applyingOrder;
  applyingOrder = true;
  try {
    if (order.kind === 'stopped') return target.closeSilently(order.conversationId, order.userId);
    if (order.kind === 'expire-member') return target.expireMember(order.conversationId, order.userId);
    if (order.kind === 'block-cut') return target.cutPairLocally(order.userA, order.userB);
    return target.expireConversation(order.conversationId);
  } finally {
    applyingOrder = wasApplying;
  }
}

/**
 * Branche l'écoute des ordres venus des autres nœuds, et rend de quoi la
 * retirer — `dispose` l'appelle, pour qu'un handler jeté ne continue pas
 * d'écrire dans le registre d'un témoin suivant.
 */
export function listenLiveLocationStopOrders(
  interServer: LiveLocationInterServer | null,
  target: LiveLocationStopTarget,
  onError: (error: unknown) => void,
): () => void {
  if (!interServer) return () => undefined;
  const listener = (payload: unknown): void => {
    try {
      applyLiveLocationStopOrder(target, payload);
    } catch (error: unknown) {
      onError(error);
    }
  };
  interServer.on(LIVE_LOCATION_STOP_RELAY, listener);
  return () => interServer.off(LIVE_LOCATION_STOP_RELAY, listener);
}
