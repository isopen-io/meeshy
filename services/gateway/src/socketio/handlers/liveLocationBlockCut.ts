/**
 * ─── LE BLOCAGE : un FILTRE D'ANNONCE, et rien d'autre (#16745) ────────────
 *
 * Deux signaux du MÊME salon filtrent déjà le blocage bidirectionnel, et le
 * disent : la frappe (`StatusHandler._typingAudienceVerdict` — « typing is
 * a more sensitive, moment-to-moment signal than presence ») et le regard
 * (`ConversationViewingHandler` — « exclut les pairs bloqués dans les deux
 * sens »). Ce handler n'avait AUCUNE occurrence de `block` : ses quatre
 * diffusions partaient au salon entier, et `replayLiveLocationsTo` rejouait
 * spontanément la dernière position connue à tout socket qui entre.
 *
 * Un blocage ne retire personne d'une conversation — `routes/directory/blocks.ts`
 * pousse l'id dans `User.blockedUserIds` et coupe NOMMÉMENT les canaux temps
 * réel (`cancelAutoAcquaintanceOnBlock`, `stopBringsAfterUserBlock`,
 * `cutTalkiesOnBlock`, `refreshNowPlayingAfter`). La position en direct n'était
 * pas dans cette énumération, et c'est le plus révélateur des cinq.
 *
 * `LiveLocationSession.blockRelated` est un **FILTRE D'ANNONCE**. Il ne sert
 * qu'aux deux événements qui RÉVÈLENT une coordonnée — `started` et `updated` —
 * et il n'est JAMAIS utilisé autrement :
 *
 *   - comme liste d'EXCLUSION, jamais comme liste de DESTINATAIRES. La loi
 *     partagée `getBlockRelatedUserIds` rend l'ensemble bidirectionnel ENTIER du
 *     partageur, **à l'échelle du dépôt et sans notion de conversation** — son
 *     doc-comment le dit : « an id in this set that owns no socket contributes
 *     nothing to AN EXCLUSION LIST ». L'INVERSER en destinations adresserait des
 *     gens qui ne sont pas dans le fil, et leur apprendrait l'existence d'un
 *     identifiant de conversation et d'un partage. Une première version de ce
 *     lot le faisait, pour retirer l'épingle d'un pair bloqué en cours de route ;
 *     c'était une porte NEUVE, pire que le défaut fermé ;
 *   - et **les RÉTRACTATIONS ne sont pas filtrées du tout.**
 *
 * ─── Pourquoi une rétractation ne se filtre pas ─────────────────────────────
 *
 * `location:live-stopped` ne porte aucune position : `{conversationId, userId,
 * stoppedAt}`. Le filtrer coûterait beaucoup plus qu'il ne protège, et le
 * raisonnement se tient en deux lignes.
 *
 * Qui porte l'épingle ? Ceux à qui un `started` est parvenu. Cet ensemble n'est
 * PAS le complément de `blockRelated` : il dépend de l'instant de chaque
 * annonce, d'un redémarrage de partage sur un second appareil, d'une
 * reconnexion, d'un rafraîchissement arrivé entre-temps. Le serveur ne peut pas
 * le connaître sans tenir une algèbre d'intersections à travers toutes les
 * annonces de la session — et la moindre erreur, dans ce sens-là, LAISSE une
 * position RÉELLE plantée sur la carte d'un pair bloqué jusqu'au terme, c'est-à-
 * dire jusqu'à huit heures, sans aucun chemin de retrait.
 *
 * Le filtre inverse, lui, concède UN événement sans position à un
 * CO-PARTICIPANT, qui apprend qu'un partage a eu lieu dans un fil qu'il partage
 * déjà. Entre les deux, le choix n'est pas serré :
 *
 * | posture du retrait | ce qu'elle coûte |
 * |---|---|
 * | filtré | une épingle sur une position réelle, jusqu'à 8 h, chez un bloqué |
 * | **non filtré** | un événement sans position, une fois par partage, à un membre du fil |
 *
 * Conséquence directe, et c'est la propriété qui rend le tout robuste : **aucun
 * invariant d'état ne porte le retrait.** Il n'y a rien à tenir à jour, rien à
 * rejouer si une émission se perd, rien à recalculer au redémarrage d'un
 * partage, et rien à décider entre union et intersection quand un compte a deux
 * appareils. Les quatre chemins de retrait du cycle de vie (arrêt explicite,
 * terme, socket mort, clôture ou sortie du fil) diffusent au salon.
 *
 * Même principe au regard, #16752 : là-bas `SocketViewing.blockRelated` filtre
 * `viewing:start`, l'instantané et `viewing:activity`, et les deux rétractations
 * partent sans exclusion.
 *
 *
 * **Déménagée de `LocationHandler` par #23711**, avec les deux LECTURES qui
 * alimentent ce filtre : la doctrine du blocage vit désormais avec la classe
 * qui la porte, et les renvois du handler nomment ce fichier plutôt qu'« en-tête ».
 */
import type { MeeshyIOServer as SocketIOServer } from '../typed-socket';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { SERVER_EVENTS, ROOMS } from '@meeshy/shared/types/socketio-events';
import type { LocationLiveStoppedEventData } from '@meeshy/shared/types/socketio-events';
import { BoundedTtlCache } from '../../utils/bounded-cache';
import { getBlockRelatedUserIds } from '../../utils/blocking';
import { refusesMinorInConversationOfType } from '../../services/messaging/globalMinorGate';
import { admitLiveLocationIn } from './liveLocationAdmission';
import { enhancedLogger } from '../../utils/logger-enhanced';

const logger = enhancedLogger.child({ module: 'LocationHandler' });

/**
 * Le pas de rafraîchissement de `blockRelated` sur le chemin chaud.
 *
 * Un partage vit jusqu'à huit heures (`durationMinutes` ≤ 480) : une lecture
 * faite au seul départ laisserait un blocage POSTÉRIEUR sans effet pendant tout
 * le reste — c'est-à-dire le symptôme même qu'on corrige, à un instant près.
 * Relire à chaque `live-update` est l'autre extrême : une position par seconde
 * et par partageur, sur le chemin que l'en-tête de `_readConversationGate`
 * protège explicitement.
 *
 * Une minute borne l'exposition sans mettre la base sur le trajet du GPS, et
 * une TENTATIVE échouée repousse l'horloge de la même façon : une base en
 * difficulté est interrogée une fois par minute, pas à chaque point.
 *
 * CE QUE CETTE MINUTE VAUT, EN POINTS, parce qu'une borne de temps ne dit pas
 * son coût : `LOCATION_LIVE_UPDATE` plafonne à **120 points par minute et par
 * compte** (`socket-rate-limiter.ts`, « ~2 GPS updates/sec »). Un blocage qui
 * tombe juste après un rafraîchissement laisse donc passer jusqu'à **120
 * positions successives** — une trajectoire, pas un instant. Le jumeau de la
 * frappe relit à CHAQUE `typing:start` ; ici ce serait 120 lectures par minute
 * et par partageur. La seule façon de fermer la fenêtre sans la payer est de
 * faire couper le partage par la ROUTE de blocage, comme `cutTalkiesOnBlock`
 * coupe le talkie : c'est `cutPair` (#16794). La passerelle est mono-instance,
 * donc cette coupure couvre tous les partages ; ce que la minute vaut encore à
 * la deuxième instance est écrit dans `services/liveLocation/liveLocationCut.ts`.
 */
export const BLOCK_SET_REFRESH_MS = 60_000;

/**
 * Le verdict d'une session INCONNUE, retenu sous le même pas d'une minute que
 * l'ensemble de blocage d'une session connue (#16791) : `refused` = la règle 5
 * a dit non ; un ensemble = la règle 5 a admis ET le blocage est PROUVÉ. Une
 * lecture de blocage qui n'a rien prouvé n'est jamais retenue. Borné : une
 * entrée par (fil, partageur) actif après un redémarrage, et le pas l'évince.
 */
export type UnknownSessionVerdict = 'refused' | ReadonlySet<string>;
const UNKNOWN_SESSION_VERDICT_MAX = 10_000;

// Préfixée par la longueur plutôt que jointe par un séparateur : les deux
// moitiés sont des identifiants opaques (ObjectId, ou jeton de session pour
// un anonyme), et aucun caractère ne peut être déclaré absent des deux.
export const sessionKey = (conversationId: string, userId: string): string =>
  `${conversationId.length}:${conversationId}:${userId}`;
const userOfSessionKey = (key: string): string => {
  const separator = key.indexOf(':');
  return key.slice(separator + 1 + Number(key.slice(0, separator)) + 1);
};
const conversationOfSessionKey = (key: string): string => {
  const separator = key.indexOf(':');
  return key.slice(separator + 1, separator + 1 + Number(key.slice(0, separator)));
};

/** Ce que la coupure lit et réécrit d'un partage en cours — la session du handler en est un sur-type. */
type CutSession = {
  readonly conversationId: string;
  readonly userId: string;
  readonly blockRelated: ReadonlySet<string>;
  readonly expiresAt: Date;
};

type LiveLocationBlockCutDeps<S extends CutSession> = {
  readonly io: SocketIOServer;
  readonly prisma: PrismaClient;
  /**
   * La carte en LECTURE SEULE (#23983). Elle était déclarée `Map` — donc
   * écrivable — alors que cette unité n'en lit que les entrées : le type dit
   * désormais ce que la porte ci-dessous exige.
   */
  readonly sessions: ReadonlyMap<string, S>;
  /**
   * LA PORTE D'ÉCRITURE du registre (#23600, extraite en unité par #23983),
   * reçue en dépendance plutôt que remplacée par un `sessions.set` d'ici.
   *
   * Depuis que la carte est MIROITÉE dans le sac des sockets qui hébergent les
   * partages, toute écriture doit republier le miroir. La coupure n'écrit
   * aujourd'hui que `blockRelated`, qui ne voyage PAS — donc un `set` direct ne
   * casserait rien d'aujourd'hui. C'est exactement pourquoi la porte est posée
   * ici : une écriture qui sauterait le miroir ne ROUGIRAIT pas, et elle
   * dériverait en silence le jour où un champ servi par le rattrapage rejoint
   * cette unité.
   */
  readonly setSession: (key: string, session: S) => void;
  readonly now: () => Date;
  readonly ttlMs: number;
};

/**
 * Le BLOCAGE d'un partage de position : la coupure, les deux mémoires du pas
 * qu'elle tient à jour, et les DEUX LECTURES qui les alimentent. Extraite de
 * `LocationHandler` (budget de taille), qui en garde les verbes de socket et la
 * vie des sessions.
 *
 * Les deux lectures ont rejoint cette unité avec #23711, et elles n'y sont pas
 * pour faire de la place : `blockRelatedOf` ne faisait rien d'autre que
 * d'appeler `withRecentCuts`, et `unknownSessionVerdict` écrivait DIRECTEMENT
 * dans `unknownSessionVerdicts` depuis le handler. Les deux mémoires de ce pas
 * étaient donc publiques pour un seul lecteur, qui vivait ailleurs.
 */
export class LiveLocationBlockCut<S extends CutSession> {
  private readonly unknownSessionVerdicts: BoundedTtlCache<string, UnknownSessionVerdict>;
  /**
   * Les pairs coupés par `cutPair` depuis moins d'un pas (#16794), par compte.
   * Une lecture de blocage PARTIE avant l'écriture du blocage et rendue après la
   * coupure (départ, rafraîchissement, verdict d'une session inconnue) rendrait
   * l'ensemble d'avant ; `withRecentCuts` y ajoute donc ces pairs. Passé le pas,
   * toute lecture voit le blocage écrit, et un déblocage reste exclu au plus ce
   * pas — l'audience ne s'élargit jamais sur un doute.
   */
  private readonly recentCuts: BoundedTtlCache<string, ReadonlySet<string>>;
  /**
   * Les fils qui ont cessé d'admettre un lieu en clair (clôture, bascule e2ee),
   * datés par un compteur MONOTONE (#13365). Une lecture d'admission prend un
   * repère AVANT de lire ; si le fil s'est éteint pendant ses `await`, ce
   * qu'elle a lu est périmé et elle ne l'applique pas. Sans ce repère, un
   * démarrage qui a lu `server` ouvrait sa session APRÈS que la bascule avait
   * éteint le fil, pour toute sa durée.
   */
  private readonly endedConversations: BoundedTtlCache<string, number>;
  private endSequence = 0;

  constructor(private readonly deps: LiveLocationBlockCutDeps<S>) {
    const cache = { maxSize: UNKNOWN_SESSION_VERDICT_MAX, ttlMs: deps.ttlMs, now: () => deps.now().getTime() };
    this.unknownSessionVerdicts = new BoundedTtlCache(cache);
    this.recentCuts = new BoundedTtlCache(cache);
    this.endedConversations = new BoundedTtlCache(cache);
  }

  /** Le repère à prendre AVANT une lecture d'admission. */
  endingMark(): number {
    return this.endSequence;
  }

  /** Le fil s'est-il éteint depuis ce repère ? */
  endedSince(conversationId: string, mark: number): boolean {
    return (this.endedConversations.get(conversationId) ?? 0) > mark;
  }

  /** L'ensemble de blocage lu en base, augmenté des pairs coupés depuis moins d'un pas. */
  withRecentCuts(userId: string, related: ReadonlySet<string>): ReadonlySet<string> {
    const cut = this.recentCuts.get(userId.toLowerCase());
    return cut ? new Set([...related, ...cut]) : related;
  }

  /**
   * UN BLOCAGE ENTRE `userA` ET `userB` (#16794), appelé par la route de blocage
   * comme `cutTalkiesOnBlock` coupe le talkie.
   *
   * L'exclusion du pair est posée SUR-LE-CHAMP dans chaque session de la paire,
   * sans attendre le pas de `BLOCK_SET_REFRESH_MS` ni relire la base : le point
   * suivant ne lui parvient plus. Le verdict retenu d'une session INCONNUE est
   * oublié, donc relu au point suivant. Le partage continue pour les autres
   * membres du fil.
   *
   * Chacun des deux reçoit ensuite le retrait de l'épingle de l'autre, sur ses
   * seules sockets PRÉSENTES dans le fil (la room est l'autorisation, comme au
   * rattrapage) : une socket du pair hors du fil n'apprend ni l'identifiant de
   * la conversation ni l'existence du partage. Le retrait ne porte aucune
   * position, et un partage déjà terminé n'en annonce pas un second.
   */
  async cutPair(pair: { readonly userA: string; readonly userB: string }): Promise<void> {
    // Les rooms personnelles sont en minuscules : un pair rangé dans une autre
    // casse ne serait ni exclu ni joint par le retrait.
    const userA = pair.userA.toLowerCase();
    const userB = pair.userB.toLowerCase();
    const peerOf = (userId: string): string | null => {
      const id = userId.toLowerCase();
      if (id === userA) return userB;
      return id === userB ? userA : null;
    };
    [[userA, userB], [userB, userA]].forEach(([userId, peer]) => {
      this.recentCuts.set(userId, new Set([...(this.recentCuts.get(userId) ?? []), peer]));
    });
    // Une session INCONNUE (antérieure au redémarrage) dont les points partaient
    // au pair lui a posé une épingle : elle se retire comme celle d'une session
    // connue, avant que le verdict retenu ne s'efface.
    const unknownPinned = [...this.unknownSessionVerdicts.keys()].flatMap(key => {
      const userId = userOfSessionKey(key);
      const peer = peerOf(userId);
      if (peer === null) return [];
      const verdict = this.unknownSessionVerdicts.get(key);
      this.unknownSessionVerdicts.delete(key);
      const reachedPeer = verdict !== undefined && verdict !== 'refused' && ![...verdict].some(id => id.toLowerCase() === peer);
      return reachedPeer ? [{ pinned: { conversationId: conversationOfSessionKey(key), userId }, peer }] : [];
    });

    const now = this.deps.now();
    const cut = [...this.deps.sessions].flatMap(([key, session]) => {
      const peer = peerOf(session.userId);
      return peer === null ? [] : [{ key, session, peer }];
    });
    cut.forEach(({ key, session, peer }) =>
      this.deps.setSession(key, { ...session, blockRelated: new Set([...session.blockRelated, peer]) }));

    const retractions = await Promise.allSettled([
      ...cut.filter(({ session }) => now < session.expiresAt).map(({ session, peer }) => this._retractPinFrom(session, peer)),
      ...unknownPinned.map(({ pinned, peer }) => this._retractPinFrom(pinned, peer)),
    ]);
    retractions
      .filter((result): result is PromiseRejectedResult => result.status === 'rejected')
      .forEach(result => logger.error('live location pin not retracted after block', { error: result.reason }));
  }

  /**
   * L'ensemble bidirectionnel du blocage pour ce partageur, ou `null` quand la
   * lecture N'A RIEN PROUVÉ (#16745) — trois états, jamais deux (cycle 127).
   *
   * Un `Set` vide se lirait « personne à exclure » : confondre les deux ferait
   * d'une bascule de réplique une autorisation de diffusion. L'arbitrage du
   * `unknown` se décide par ce qui est en jeu, et une coordonnée GPS vivante
   * est un secret — chaque appelant qui RÉVÈLE se tait donc plutôt que
   * d'élargir son audience.
   *
   * Un participant ANONYME n'a pas de ligne `User` : il ne peut ni bloquer ni
   * être bloqué, et l'ensemble vide est alors une PREUVE, pas une ignorance.
   */
  async blockRelatedOf(context: { readonly userId: string; readonly isAnonymous: boolean }): Promise<ReadonlySet<string> | null> {
    if (context.isAnonymous) return new Set();
    try {
      const related = await getBlockRelatedUserIds(this.deps.prisma, context.userId);
      return this.withRecentCuts(context.userId, related);
    } catch (error: unknown) {
      logger.error('live location block lookup failed', { error, userId: context.userId });
      return null;
    }
  }

  /**
   * La règle 5 et l'ensemble de blocage d'une session INCONNUE, lus au plus une
   * fois par minute et par (fil, partageur) (#16791). Sans ce mémo, le chemin
   * payait les deux lectures à CHAQUE point — ~240 requêtes par minute et par
   * partageur au plafond de `LOCATION_LIVE_UPDATE`, pendant jusqu'à huit heures
   * après chaque redémarrage. La session n'est PAS reconstruite (cf. l'en-tête
   * de `LocationHandler`).
   *
   * `null` = la lecture de blocage n'a rien prouvé : le point se tait, et rien
   * n'est retenu, donc le point suivant relit (fail-closed, comme avant).
   */
  async unknownSessionVerdict(
    key: string,
    conversationId: string,
    context: { readonly userId: string; readonly isAnonymous: boolean },
    now: Date,
  ): Promise<UnknownSessionVerdict | null> {
    const retained = this.unknownSessionVerdicts.get(key);
    if (retained !== undefined) return retained;
    const mark = this.endingMark();
    // #13365 — la loi du démarrage, clôture et bout en bout compris : une
    // session qu'aucun démarrage n'a admise ne la contourne pas point par point.
    const admission = await admitLiveLocationIn(this.deps.prisma, conversationId);
    const refused = admission.refusal !== null || await refusesMinorInConversationOfType(this.deps.prisma, {
      conversationType: admission.conversationType,
      userId: context.isAnonymous ? null : context.userId,
      now,
    });
    const read = refused ? 'refused' : await this.blockRelatedOf(context);
    // Un fil éteint pendant la lecture a rendu un verdict périmé (#13365).
    const verdict = this.endedSince(conversationId, mark) ? 'refused' : read;
    if (verdict !== null) this.unknownSessionVerdicts.set(key, verdict);
    return verdict;
  }

  /**
   * Le pas d'une minute d'une session CONNUE : la loi d'admission rejouée, puis
   * le blocage (#13365). Une session admise au départ ne l'est pas pour huit
   * heures : si la coupure de la bascule a échoué, ou si l'ordre de la grappe
   * s'est perdu (« le recours d'un ordre perdu est le terme », #23711), c'est ce
   * pas qui l'éteint — au plus une minute après, jamais à son terme. `'refused'`
   * = le fil n'admet plus de lieu en clair ; `null` = le blocage n'a rien prouvé.
   */
  async refreshKnownSession(
    conversationId: string,
    context: { readonly userId: string; readonly isAnonymous: boolean },
  ): Promise<'refused' | ReadonlySet<string> | null> {
    const mark = this.endingMark();
    const admission = await admitLiveLocationIn(this.deps.prisma, conversationId);
    if (admission.refusal !== null) return 'refused';
    const related = await this.blockRelatedOf(context);
    return this.endedSince(conversationId, mark) ? 'refused' : related;
  }

  /**
   * Une conversation qui cesse d'admettre un lieu en clair — clôture, ou bascule
   * en bout en bout (#13365) : le fil est daté (`endedSince`), et chaque verdict
   * retenu d'une session INCONNUE de ce fil devient un refus sur-le-champ, sans
   * attendre la fin de son pas. Sans
   * cela, une minute de points partait encore en clair après la bascule. Rend
   * les sessions dont les points partaient, pour que leur épingle se retire.
   */
  refuseUnknownSessionsIn(conversationId: string): ReadonlyArray<Pick<CutSession, 'conversationId' | 'userId'>> {
    this.endSequence += 1;
    this.endedConversations.set(conversationId, this.endSequence);
    return [...this.unknownSessionVerdicts.keys()].flatMap(key => {
      if (conversationOfSessionKey(key) !== conversationId) return [];
      const verdict = this.unknownSessionVerdicts.get(key);
      this.unknownSessionVerdicts.set(key, 'refused');
      return verdict === undefined || verdict === 'refused' ? [] : [{ conversationId, userId: userOfSessionKey(key) }];
    });
  }

  private async _retractPinFrom(session: Pick<CutSession, 'conversationId' | 'userId'>, peerId: string): Promise<void> {
    const room = ROOMS.conversation(session.conversationId);
    const eventData: LocationLiveStoppedEventData = {
      conversationId: session.conversationId,
      userId: session.userId,
      stoppedAt: this.deps.now(),
    };
    const sockets = await this.deps.io.in(ROOMS.user(peerId)).fetchSockets();
    sockets
      .filter(peerSocket => peerSocket.rooms.has(room))
      .forEach(peerSocket => peerSocket.emit(SERVER_EVENTS.LOCATION_LIVE_STOPPED, eventData));
  }
}
