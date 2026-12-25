/**
 * Comment Reaction Handler
 * Gère les réactions emoji sur les commentaires de posts (ajout, suppression, synchronisation)
 *
 * Mirrors ReactionHandler exactly, substituting:
 *   messageId       → commentId
 *   conversationId  → postId
 *   participantId   → userId
 *   ROOMS.conversation → ROOMS.post
 *   ReactionService → CommentReactionService
 *   Anonymous users are rejected (comments require registered users to react)
 */

import { stickerFromMetadata } from '../../services/stickers/messageSticker';
import type { MeeshySocket as Socket } from '../typed-socket';
import type { MeeshyIOServer as SocketIOServer } from '../typed-socket';
import { PrismaClient } from '@meeshy/shared/prisma/client';
import { NotificationService } from '../../services/notifications/NotificationService';
import { retractReactionNotifications } from '../../services/notifications/retractReactionNotifications';
import {
  CommentReactionService,
  type CommentReactionSync,
  type CommentReactionUpdateEvent,
} from '../../services/CommentReactionService';
import { getConnectedUser, type SocketUser } from '../utils/socket-helpers';
import type { AckOf, AckResponseOf } from '@meeshy/shared/types/socketio-events';
import { SERVER_EVENTS, ROOMS } from '@meeshy/shared/types/socketio-events';
import { validateSocketEvent } from '../../middleware/validation.js';
import {
  SocketCommentReactionAddSchema,
  SocketCommentReactionRemoveSchema,
  SocketCommentReactionRequestSyncSchema,
} from '../../validation/socket-event-schemas.js';
import { enhancedLogger } from '../../utils/logger-enhanced.js';
import { SocketRateLimiter } from '../../utils/socket-rate-limiter.js';
import { spendReactionBudget } from '../utils/reaction-budget.js';
import { admitCommentThread } from '../../services/posts/commentThreadGate.js';
import { blockedIdsAroundViewer } from '../../services/ContactDirectoryService.js';
import { createSeparatedRoomsResolver, type SeparatedRoomsResolver } from '../separatedRooms.js';
import { emitServerEvent, type ServerEventName, type ServerEventPayload } from '../serverEmit';

const logger = enhancedLogger.child({ module: 'CommentReactionHandler' });

/** Per-user token bucket: 30 reactions/min across add + remove. */
const COMMENT_REACTION_RATE_LIMIT = {
  maxRequests: 30,
  windowMs: 60_000,
  keyPrefix: 'socket:comment:reaction',
} as const;

/**
 * #22036 — L'ALLOCATION DE REJEU : combien de fois par minute un geste qui ne
 * change RIEN dans la base peut être rendu gratuit. Même rôle et même
 * dimensionnement que `REACTION_ADD_REPLAY` (3 × l'enveloppe du seau qu'elle
 * dispense) ; détail de l'arbitrage dans `socketio/utils/reaction-budget.ts`.
 *
 * UN SEUL seau, parce que le budget qu'elle dispense en est un seul : ici
 * l'ajout et le retrait partagent `COMMENT_REACTION_RATE_LIMIT`.
 */
const COMMENT_REACTION_REPLAY_ALLOWANCE = {
  maxRequests: 90,
  windowMs: 60_000,
  keyPrefix: 'socket:comment:reaction-replay',
} as const;

/** Resynchroniser un commentaire est une lecture : elle ne consomme pas le seau des réactions (#18100). */
const COMMENT_SYNC_RATE_LIMIT = {
  maxRequests: 600,
  windowMs: 60_000,
  keyPrefix: 'socket:comment:sync',
} as const;

const reactionRateLimiter = new SocketRateLimiter();

export interface CommentReactionHandlerDependencies {
  io: SocketIOServer;
  prisma: PrismaClient;
  notificationService: NotificationService;
  commentReactionService: CommentReactionService;
  connectedUsers: Map<string, SocketUser>;
  socketToUser: Map<string, string>;
}

export class CommentReactionHandler {
  private io: SocketIOServer;
  private prisma: PrismaClient;
  private notificationService: NotificationService;
  private commentReactionService: CommentReactionService;
  private connectedUsers: Map<string, SocketUser>;
  private socketToUser: Map<string, string>;
  private readonly logger = logger;

  /** La séparation autour des sujets d'une diffusion d'ACTIVITÉ (#20236). */
  private readonly separatedRooms: SeparatedRoomsResolver;

  constructor(deps: CommentReactionHandlerDependencies) {
    this.io = deps.io;
    this.prisma = deps.prisma;
    this.notificationService = deps.notificationService;
    this.commentReactionService = deps.commentReactionService;
    this.connectedUsers = deps.connectedUsers;
    this.socketToUser = deps.socketToUser;
    this.separatedRooms = createSeparatedRoomsResolver({ prisma: deps.prisma });
  }

  /**
   * La séparation autour de TOUS les sujets que l'événement nomme — l'ACTEUR,
   * l'AUTEUR du commentaire (#20236) et chaque RÉACTEUR du roster (#20337).
   * `null` ⇒ on n'annonce rien : on ne diffuse pas une activité sans savoir à
   * qui la taire.
   *
   * Seul l'ACTEUR s'exempte (`keep`). Exempter aussi l'auteur rouvrait la
   * fuite sur le chemin de RETRAIT, qui n'a de porte que sur sa branche SANS
   * EFFET (#21496) et aucune sur un retrait réel —
   * `threadContentAuthorsSeparatedFrom` — retirer sa réaction reste permis après un
   * blocage, par décision écrite.
   *
   * **Elle est lue APRÈS la mutation depuis #20337, et l'endroit où elle se lit
   * est une conséquence de ce que la charge doit PORTER.** `createUpdateEvent`
   * est le seul producteur du roster : nommer les réacteurs EXIGE de lire après
   * lui. La fenêtre de réordonnancement s'élargit donc d'un `await` — elle ne
   * s'ouvre pas (c'était déjà une LECTURE EN BASE qui siégeait là), et elle ne
   * se fermerait pas en lisant avant.
   *
   * Ces deux événements voyagent sans curseur `_seq` — `emitWithSeq` n'estampille
   * que les émissions vers UN destinataire, et celles-ci sont des diffusions de
   * ROOM — et portent un compteur ABSOLU : **aucun ordre de livraison n'est
   * promis, et ce qui rattrape l'écart est une relecture autoritative**
   * (décision du 2026-11-27, #20414). L'`unchanged`/`!removed` en dispense : un
   * no-op ne lit rien.
   *
   * **Et cette relecture n'est PAS la resynchronisation, contrairement à ce que
   * ce doc-comment invoquait : `comment:reaction-request-sync` n'a AUCUN
   * appelant applicatif.** Relevé exhaustif (#20414, décision du 2026-11-28) :
   * le serveur la sert, les deux SDK la déclarent, zéro site d'application
   * l'appelle sur iOS comme sur Android, l'événement n'existe pas côté web, et
   * le sujet iOS qui porterait son ACK n'a aucun producteur. **Ce qui corrige un
   * total périmé aujourd'hui est la relecture REST du fil**, à la prochaine
   * ouverture — et iOS PERSISTE le compteur, donc un total périmé survit au
   * redémarrage jusque-là. Son câblage, ou le retrait de ses déclarations
   * mortes, est #20778.
   *
   * Les deux faces de la question — ce que l'ordre ne garantit pas, et ce que la
   * convergence garantit (compteur absolu qui BORNE, relecture qui CORRIGE) :
   * {@link ../../../decisions/2026-11-27-les-activites-a-compteur-absolu-ne-promettent-aucun-ordre-de-livraison-20414.md}
   * {@link ../../../decisions/2026-11-28-l-ordre-de-deux-activites-de-commentaire-est-au-mieux-la-convergence-est-sa-garantie-20414.md}
   */
  private async separationAround(
    actorId: string,
    commentAuthorId: string | null | undefined,
    roster: readonly (string | null | undefined)[] = [],
  ): Promise<readonly string[] | null> {
    /* DEUX lectures, et elles ne se confondent pas (#20337, audit adversarial
       du lot) :

       — la PAIRE acteur/auteur (#20236) a une clé STABLE, donc elle reste
         CACHEABLE, et l'acteur s'y exempte (`keep`) ;
       — le ROSTER change à chaque événement, donc sa clé est à usage unique :
         elle passe HORS cache, sans quoi elle évince les entrées des appelants
         stables, dont les sept diffusions de CONTENU (#20216).

       **L'ACTEUR EST TOUJOURS EXCLU DE LA DIFFUSION DE ROOM, ET REÇOIT SA
       PROPRE CHARGE, FILTRÉE, SUR SA ROOM PERSONNELLE** (`emitToActor`). Ce
       n'est pas une exclusion : c'est le seul moyen de lui servir un roster
       qui ne nomme personne dont un blocage le sépare SANS lui retirer
       l'événement.

       Le deuxième audit adversarial a mesuré ce que l'exclusion sèche coûtait,
       et c'était le défaut même que ce lot refuse d'infliger aux tiers :
       `CommentHeartLedger` (iOS) garde son delta optimiste après l'envoi —
       « a socket aggregate is authoritative and clears the delta », dit son
       doc-comment, et `settle(delivered: true)` ne purge RIEN — si bien que
       l'acteur privé de la diffusion gardait un `+1` que plus rien n'effaçait :
       **un cœur de trop sur son propre écran**, indéfiniment. Et
       `except(ROOMS.user(actor))` retirant TOUS ses sockets, ses autres
       appareils restaient sur un compteur périmé, que iOS PERSISTE.

       `keep` n'a donc plus de raison d'être : l'acteur sort de la room dans
       tous les cas et reçoit sa charge servie. La décision de #20236 — « un
       sujet ne s'exclut pas de son PROPRE événement » — est mieux tenue
       qu'avec `keep`, puisqu'il le reçoit quelle que soit la séparation. */
    const [pair, rosterRooms] = await Promise.all([
      this.separatedRooms.roomsAround([actorId, commentAuthorId]),
      this.separatedRooms.roomsAround(roster, { cached: false }),
    ]);
    if (pair === null || rosterRooms === null) return null;
    return [...new Set([...pair, ...rosterRooms, ROOMS.user(actorId)])];
  }

  /**
   * La charge SERVIE à l'acteur, sur sa room personnelle — donc sur TOUS ses
   * appareils, et filtrée pour lui. C'est elle qui purge son delta optimiste.
   *
   * **Elle passe par `emitServerEvent`, et le premier jet ne le faisait pas.**
   * Il écrivait `(this.io.to(ROOMS.user(actorId)) as unknown as { emit: … })` —
   * MOT POUR MOT la neuvième porte d'émission du cycle 105, sur la MÊME room,
   * avec le même `as unknown as`, et le cliquet
   * (`__tests__/server-emit-door-sweep.test.ts`) la nommait en rouge. Un cast
   * vers le type NU n'ouvre pas un appel : il relâche le couple
   * `(événement, charge)` d'une ADRESSE NEUVE, que rien d'autre ne vérifie —
   * une diffusion Socket.IO n'a aucun sérialiseur pour rattraper l'écart. Et la
   * signature `(event: string, payload: unknown)` effaçait le couple jusqu'au
   * SITE D'APPEL (la quatrième forme, #18649).
   *
   * Le générique `<E>` porte la corrélation jusqu'aux deux appels, où le nom
   * est CONCRET ; dans ce corps `E` n'est pas résolu, et c'est exactement la
   * seconde surcharge d'`emitServerEvent` — l'unique effacement sanctionné du
   * dépôt. Jumelle : `PostReactionHandler`, qui l'emploie depuis toujours.
   */
  private emitToActor<E extends ServerEventName>(
    actorId: string,
    event: E,
    payload: ServerEventPayload<E>,
  ): void {
    emitServerEvent(this.io.to(ROOMS.user(actorId)), event, payload);
  }

  /**
   * **LE ROSTER EST LE TROISIÈME SUJET DE LA DIFFUSION** (#20337).
   *
   * `CommentReactionAggregation.userIds` nomme TOUS les réacteurs. Une
   * diffusion porte UNE charge pour N lecteurs : il n'existe donc aucun
   * filtrage par lecteur possible dessus, et la seule lecture honnête de la
   * leçon 275 (« une protection se mesure sur tout ce que la charge
   * TRANSPORTE ») est que chaque id nommé par la charge est un SUJET de
   * l'exclusion, au même titre que l'acteur et que l'auteur du commentaire.
   *
   * Sans cela : R a bloqué X ; X réagit au commentaire de B ; R n'est séparé
   * ni de l'acteur ni de B, donc il reçoit l'événement — et y lit l'id de X.
   *
   * **Le roster n'est PAS coupé**, bien que `PostReactionAggregation` porte
   * déjà la coupe (« NO userIds, count only ») : mesuré sur les trois clients,
   * `CommentHeartLedger.reconcile` (iOS) dérive « mon cœur » de
   * `reactorUserIds.contains(myUserId)` — et pas de `hasCurrentUser`, calculé
   * relativement à l'ACTEUR. Un roster tronqué ferait sur-compter d'un cœur
   * les clients DÉJÀ DÉPLOYÉS à chaque événement d'un tiers. La coupe est une
   * décision de contrat (rétrocompatibilité, #9223), pas un correctif de
   * confidentialité — elle se décide avec un train de release, pas ici.
   *
   * Coût : `roomsAround` lit les deux sens pour TOUS les sujets en deux
   * requêtes, quel que soit leur nombre. Ce qui change est le taux de succès
   * du cache (la clé est le tuple trié des sujets) — le roster d'UN emoji sur
   * UN commentaire, pas celui du post.
   */
  private rosterOf(updateEvent: { readonly aggregation?: { readonly userIds?: readonly string[] } }): readonly string[] {
    return updateEvent.aggregation?.userIds ?? [];
  }

  /**
   * **UN ACK NOMINATIF SE FILTRE PAR LECTEUR** (#20337).
   *
   * `comment:reaction-request-sync` rend `reactions[].userIds` : le roster
   * NOMINATIF de chaque emoji. Un `commentId` suffisait donc à obtenir l'id
   * d'un compte qu'on a bloqué — la porte d'accès garde les DEUX AUTEURS du fil
   * (`threadContentAuthorsSeparatedFrom` : le commentaire et le post qui le
   * porte, #20721), jamais les RÉACTEURS.
   *
   * Contrairement à la diffusion, cette charge n'a qu'UN lecteur : on la
   * filtre au lieu de la refuser, ce qui est strictement mieux. Le lecteur ne
   * perd jamais son PROPRE id — on n'est séparé de personne de soi-même —
   * donc rien de ce qu'il dérive de « suis-je dans le roster ? » ne change.
   *
   * **Les COMPTES ne bougent pas.** Un agrégat sans identité n'est pas visé,
   * et un `count` par lecteur ferait diverger le même commentaire d'un lecteur
   * à l'autre pour un gain nul — même décision que les compteurs bruts de
   * `separatedCommentAuthors.ts`.
   *
   * FERMÉ : `blockedIdsAroundViewer` propage son échec, et le `catch` de
   * l'appelant rend un ack d'erreur. On ne sert pas un roster sans savoir ce
   * qu'il doit taire.
   */
  /**
   * **L'ACK EST NOMINATIF, DONC IL SE FILTRE — Y COMPRIS POUR L'ACTEUR** (#20337,
   * audit adversarial du lot).
   *
   * `comment:reaction-add` / `-remove` acquittent avec l'`updateEvent`, roster
   * compris, et le contrat « ACK == broadcast » veut que ce soit le même objet.
   * L'acteur est pourtant un LECTEUR comme un autre : rien ne l'empêche de
   * réagir à un commentaire dont le roster nomme un compte qu'il a bloqué —
   * `canUserInteractWithThread` garde l'ACL du post et
   * `threadContentAuthorsSeparatedFrom` n'interroge que les deux AUTEURS du
   * fil, jamais les réacteurs ; et le chemin de RETRAIT ne l'interroge que sur sa
   * branche SANS EFFET (#21496), jamais sur un retrait réel.
   *
   * L'ACK n'ayant qu'un destinataire, il se filtre par lui — le seul endroit de
   * ce chemin où un filtrage par lecteur soit possible. L'acteur ne perd jamais
   * son propre id.
   */
  private async updateEventServedTo(
    viewerId: string,
    event: CommentReactionUpdateEvent,
  ): Promise<CommentReactionUpdateEvent> {
    const aggregation = event.aggregation as CommentReactionUpdateEvent['aggregation'] | undefined;
    if (aggregation === undefined || aggregation === null) return event;
    const userIds = aggregation.userIds as readonly string[] | undefined;
    /* Mêmes trois verdicts que `rosterServedTo`, et dans le même ordre : une
       clé ABSENTE est une forme CONNUE — il n'y a aucun roster à taire, et
       projeter y AJOUTERAIT une clé que la charge ne portait pas, ce qui
       casserait le contrat « ACK == ce que l'acteur reçoit ». Seule une valeur
       présente et non-tableau est inattendue, et celle-là se refuse. */
    if (userIds === undefined || userIds === null) return event;
    if (!Array.isArray(userIds)) {
      throw new Error('comment:reaction-* — forme de roster inattendue, filtrage impossible');
    }
    /* **UNE PANNE DE LECTURE DÉGRADE LE ROSTER, ELLE N'ANNULE PAS L'ÉVÉNEMENT**
       (#20337, 3e audit adversarial).
       Cette fonction est appelée APRÈS que la mutation est committée. Laisser
       lever plaçait le `catch` du handler devant une écriture RÉUSSIE : l'ACK
       disait `success: false`, et `separationAround` n'était jamais appelée —
       donc la diffusion était annulée pour TOUTE LA SALLE, alors que sa propre
       lecture de blocage aurait peut-être abouti. Pire, le delta optimiste de
       l'acteur n'était jamais purgé : le cœur de trop revenait par cette porte,
       celle que ce tour venait de fermer.
       L'arbitrage est celui de `NotificationService.messageLiveness` — trois
       états, et `unknown` se traite selon ce qui est en jeu : fail-CLOSED sur le
       SECRET, fail-OPEN sur la LIVRAISON. Ici le secret est le ROSTER, pas
       l'événement : un roster VIDE ne nomme personne, donc on le vide et on
       livre.

       **Et cette dégradation repose sur une propriété d'un AUTRE fichier :**
       `getBlockRelatedUserIds` (`utils/blocking.ts`) fait ses deux lectures en
       `Promise.all`, donc l'échec de l'une rejette l'ENSEMBLE. Avec un
       `allSettled` « pour la résilience », une demi-lecture rendrait un
       `separated` INCOMPLET — donc un roster PARTIELLEMENT filtré, fail-OPEN
       sous un `.catch` qui se croit fermé. Le `=== null` ci-dessous distingue
       « lecture tombée » (`[]`, ne nomme personne) de « aucun blocage »
       (roster entier) ; il ne peut rien contre une lecture à moitié servie. */
    const separated = await blockedIdsAroundViewer(this.prisma, viewerId)
      .then((ids) => new Set(ids))
      .catch((error: unknown) => {
        /* `error`, pas `warn` : un filtre de CONFIDENTIALITÉ vient de cesser
           de fonctionner. Un `warn` ne sera pas regardé, et la dégradation est
           silencieuse pour l'utilisateur (son roster est vide, pas absent). */
        this.logger.error('roster de l’acteur non filtrable — servi VIDE, l’événement part quand même', error, { viewerId });
        return null;
      });
    const served = separated === null ? [] : userIds.filter((id) => !separated.has(id));
    /* **LISTE BLANCHE, INCONDITIONNELLE** — jumelle de `rosterServedTo`, et le
       deuxième audit a eu raison de la réclamer ici aussi : cette fonction est
       NÉE dans le lot qui condamnait le spread, et elle spreadait. Projeter
       même quand il n'y a rien à taire rend la FORME servie indépendante du
       lecteur : sans cela, un champ ajouté en amont disparaîtrait pour les
       seuls lecteurs qui ont des blocages — le défaut le plus coûteux à
       reproduire qui soit. */
    return {
      ...event,
      aggregation: {
        emoji: aggregation.emoji,
        count: aggregation.count,
        hasCurrentUser: aggregation.hasCurrentUser,
        userIds: served,
      },
    };
  }

  private async rosterServedTo(
    viewerId: string,
    sync: CommentReactionSync,
  ): Promise<CommentReactionSync> {
    const reactions = sync?.reactions as CommentReactionSync['reactions'] | undefined;
    /* Une forme INATTENDUE se REFUSE, elle ne se sert pas telle quelle : un
       garde qui ne sait pas filtrer doit lever, pas passer (#20337, audit
       adversarial — ce prédicat était fail-OPEN). Le `catch` de l'appelant rend
       alors un ack d'erreur. Un tableau VIDE, lui, est une forme connue : il
       n'y a rien à taire. */
    if (reactions === undefined || reactions === null) return sync;
    if (!Array.isArray(reactions)) {
      throw new Error('comment:reaction-request-sync — forme de roster inattendue, filtrage impossible');
    }
    if (reactions.length === 0) return sync;
    const separated = new Set(await blockedIdsAroundViewer(this.prisma, viewerId));
    /* **UNE LISTE BLANCHE, JAMAIS UN SPREAD, ET INCONDITIONNELLEMENT.** `{ ...reaction, userIds: filtré }`
       garde la chaîne gardée et RECOPIE tout champ voisin — c'est ainsi que
       `users[]` (nom affiché, avatar, horodatage) a traversé ce filtre en
       citant la leçon 275 dans son propre doc-comment. Les quatre champs du
       contrat sont donc PROJETÉS un par un : un champ nominatif ajouté en amont
       ne peut plus rider, et s'il est légitime il faudra l'ajouter ICI — c'est
       fail-closed, le bon défaut pour un filtre de confidentialité. */
    return {
      ...sync,
      reactions: reactions.map((reaction) => ({
        emoji: reaction.emoji,
        count: reaction.count,
        hasCurrentUser: reaction.hasCurrentUser,
        userIds: (reaction.userIds ?? []).filter((id: string) => !separated.has(id)),
      })),
    };
  }

  /**
   * L'audience d'une réaction de commentaire : la room du POST **et le salon de
   * fil de l'AUTEUR du commentaire** (#23833).
   *
   * ## Pourquoi la room du post ne suffit pas
   *
   * `ROOMS.post(<id>)` n'est rejointe que par `post:join`, c'est-à-dire **tant
   * qu'un écran MONTRE cette publication**. `ROOMS.feed(<userId>)` est rejointe
   * **inconditionnellement à l'authentification** de tout compte inscrit
   * (`AuthHandler` → `admitPersonalRooms(…, { withFeedRoom: true })`).
   *
   * L'auteur d'un commentaire qui n'a pas la publication à l'écran était donc,
   * par construction, hors de la seule adresse que ce transport servait — alors
   * que son jumeau REST lui sert ce salon depuis toujours
   * (`socialEmissionCore.emitCommentActivity`, dont le doc-comment nomme les
   * deux adresses). Deux transports de la MÊME mutation, deux audiences.
   *
   * ## Une seule émission, et l'exclusion fait le travail du garde
   *
   * Socket.IO ne dédoublonne par socket que PAR ÉMISSION : les deux adresses
   * partent donc ensemble, sans quoi l'auteur qui a AUSSI la publication à
   * l'écran recevrait deux copies. Et `except(separated)` retire ses sockets
   * quand la loi l'en sépare — là où le jumeau REST, qui émet le salon de fil
   * dans une émission SÉPARÉE et sans `except`, doit poser un garde explicite.
   * L'acteur y est toujours (#20337), donc le cas « on aime son propre
   * commentaire » ne double pas non plus : il reçoit sa charge filtrée par
   * `emitToActor`, et rien d'autre. La branche sans `except()` est donc
   * **morte pour les deux appelants** — elle reste parce que la fonction ne
   * présuppose pas ses appelants, mais `except()` est la règle ici, pas
   * l'exception. (Note héritée de `postRoom`, que ce lot remplace.)
   *
   * Un auteur ABSENT (`null` / `undefined`) ne nomme aucune adresse de plus :
   * la fonction retombe exactement sur `postRoom`.
   */
  private commentActivityAudience(
    postId: string,
    commentAuthorId: string | null | undefined,
    separated: readonly string[],
  ) {
    const base = commentAuthorId
      ? this.io.to(ROOMS.post(postId)).to(ROOMS.feed(commentAuthorId))
      : this.io.to(ROOMS.post(postId));
    return separated.length > 0 ? base.except([...separated]) : base;
  }

  /**
   * Ajoute une réaction à un commentaire
   */
  async handleAddReaction(
    socket: Socket,
    data: { commentId: string; postId: string; emoji: string },
    callback?: AckOf<'comment:reaction-add'>
  ): Promise<void> {
    try {
      const schemaValidation = validateSocketEvent(SocketCommentReactionAddSchema, data);
      if (schemaValidation.success === false) {
        if (callback) callback({ success: false, error: schemaValidation.error });
        return;
      }
      const validated = schemaValidation.data;

      const userIdOrToken = this.socketToUser.get(socket.id);
      if (!userIdOrToken) {
        const errorResponse: AckResponseOf<'comment:reaction-add'> = {
          success: false,
          error: 'User not authenticated',
        };
        if (callback) callback(errorResponse);
        return;
      }

      const userResult = getConnectedUser(userIdOrToken, this.connectedUsers);
      const user = userResult?.user;
      const userId = userResult?.realUserId || userIdOrToken;
      const isAnonymous = user?.isAnonymous || false;

      if (isAnonymous) {
        const errorResponse: AckResponseOf<'comment:reaction-add'> = {
          success: false,
          error: 'Only registered users can react',
        };
        if (callback) callback(errorResponse);
        return;
      }

      // #22036 — le seau se dépense ici et se REND dans la branche idempotente
      // ci-dessous (rien n'a changé dans la base), borné par l'allocation de
      // rejeu. Un geste REFUSÉ, lui, ne rend rien.
      const budget = await spendReactionBudget({
        limiter: reactionRateLimiter,
        actorKey: userId,
        budget: COMMENT_REACTION_RATE_LIMIT,
        replayAllowance: COMMENT_REACTION_REPLAY_ALLOWANCE,
      });
      const rateLimitAllowed = budget.allowed;
      if (!rateLimitAllowed) {
        this.logger.warn('[CommentReactionHandler] comment:reaction-add rate limit exceeded', { userId, commentId: validated.commentId });
        if (callback) callback({ success: false, error: 'Rate limit exceeded' });
        return;
      }

      // Le fil hérite de l'audience de son post, et réagir est une INTERACTION.
      // Le post est résolu DEPUIS le commentaire : le `postId` du payload est
      // fourni par le client et n'est JAMAIS cru — ni pour l'audience, ni pour
      // adresser la diffusion (voir `postId` ci-dessous).
      // Refus indistinct d'un commentaire inexistant — pas d'oracle.
      const thread = await admitCommentThread(this.prisma, validated.commentId, userId, 'interact');
      if (!thread) {
        this.logger.warn('[CommentReactionHandler] comment:reaction-add denied (visibility)', { userId, commentId: validated.commentId });
        if (callback) callback({ success: false, error: 'Comment not found' });
        return;
      }
      const postId = thread.postId;

      const reaction = await this.commentReactionService.addReaction({
        commentId: validated.commentId,
        userId,
        emoji: validated.emoji,
      });

      if (!reaction) {
        const errorResponse: AckResponseOf<'comment:reaction-add'> = {
          success: false,
          error: 'Failed to add reaction',
        };
        if (callback) callback(errorResponse);
        return;
      }

      // `postId` = celui du COMMENTAIRE, jamais celui du payload. Trois raisons,
      // et la vérité est déjà en main (`thread.postId`), donc gratuite :
      //
      // 1. ADRESSE. `handleJoinPost` fait entrer les viewers dans la room de la
      //    cible RÉSOLUE (`resolveConsumptionTarget` : un repost simple n'a pas
      //    de vie sociale propre, sa room est celle de sa racine). Un
      //    commentaire est lui aussi toujours écrit sur la cible résolue
      //    (`routes/posts/comments.ts` § `targetPostId`). Diffuser vers l'id
      //    brut du client — celui de la carte affichée, donc le REPOST —
      //    envoyait l'événement dans une room où personne n'est jamais entré :
      //    tous les autres lecteurs gardaient un compteur périmé, en silence,
      //    puisque l'ACK de l'acteur, lui, disait `success`.
      // 2. INTÉGRITÉ. `postId` est la CLÉ de cache côté client
      //    (`patchCommentInPostCaches` web, `FeedPersistenceActor` iOS). Un
      //    `postId` arbitraire y injectait l'agrégation d'un commentaire
      //    étranger, et divulguait au passage son existence et son décompte à
      //    l'audience d'un post sans rapport.
      // 3. INVARIANT PARTAGÉ. `PostReactionHandler` porte déjà la cible
      //    résolue dans SA room et SON payload (`targetPostId`, tâche 9). Les
      //    deux handlers implémentent la même règle ; seul celui-ci croyait le
      //    client — le seul écart qu'aucun test ne regardait, parce qu'en
      //    nominal les deux ids coïncident.
      const updateEvent = await this.commentReactionService.createUpdateEvent(
        validated.commentId,
        validated.emoji,
        'add',
        userId,
        postId
      );

      // Contrat ACK == broadcast : on renvoie l'`updateEvent` (commentId, postId,
      // userId, emoji, action, aggregation, timestamp) — le MÊME objet que le
      // broadcast `comment:reaction-added`. Le web ignore `data`, l'iOS le décode en
      // `SocketCommentReactionUpdateEvent`. La `reaction` brute cassait le décodage iOS.
      /* UNE seule lecture des blocages de l'acteur, pour son ACK ET pour sa
         charge personnelle (#20337, 2e audit — elle était payée pour un ACK
         qu'aucun client ne lit). */
      const servedToActor = await this.updateEventServedTo(userId, updateEvent);
      const successResponse: AckResponseOf<'comment:reaction-add'> = {
        success: true,
        data: servedToActor,
      };
      if (callback) callback(successResponse);

      if (reaction.unchanged) {
        // Idempotent no-op: the user already had exactly this emoji on this comment
        // (re-fire — optimistic double-fire, a socket retry after a lost ACK, or a
        // second device echoing the same tap). Nothing changed in the DB, so the
        // success ACK above already gives the client its desired end-state. Skip the
        // broadcast and the author notification — re-emitting them spams every
        // post-room socket and re-notifies the author for a reaction that never
        // changed state. Mirrors ReactionHandler.handleReactionAdd's `unchanged`
        // guard and this handler's own already-absent guard on remove.
        // #22036 — et le jeton se rend : rien n'a été écrit. L'agrégation
        // au-dessus, elle, a bien eu lieu — elle compose le `data` de l'accusé,
        // qu'un accusé nu fait rejeter au décodeur iOS — donc ce que le rendu
        // dispense n'est pas une lecture gâchée, c'est une lecture que le
        // client REÇOIT. Borné par l'allocation de rejeu.
        await budget.rendre();
        return;
      }

      /* APRÈS `createUpdateEvent`, parce que les sujets incluent le ROSTER que
         lui seul produit (#20337). L'émission reste synchrone après la lecture,
         et l'`unchanged` ci-dessus en dispense : un no-op ne lit rien. */
      const separated = await this.separationAround(userId, thread.authorId, this.rosterOf(updateEvent));

      if (separated !== null) {
        this.commentActivityAudience(postId, thread.authorId, separated).emit(SERVER_EVENTS.COMMENT_REACTION_ADDED, updateEvent);
        /* L'acteur est hors de la room (voir `separationAround`) : sa charge
           SERVIE part sur sa room personnelle, donc sur tous ses appareils.
           C'est elle qui purge son delta optimiste. */
        this.emitToActor(userId, SERVER_EVENTS.COMMENT_REACTION_ADDED, servedToActor);
      }

      // Fire-and-forget: notification errors must not reach the outer catch after
      // success was already confirmed to the client.
      this._createCommentReactionNotification(
        validated.commentId,
        postId,
        validated.emoji,
        userId
      ).catch(err => this.logger.error('comment reaction notification failed', err, { commentId: validated.commentId }));
    } catch (error: unknown) {
      this.logger.error('Failed to add comment reaction', error, { userId: this.socketToUser.get(socket.id) });
      const errorResponse: AckResponseOf<'comment:reaction-add'> = {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to add reaction',
      };
      if (callback) callback(errorResponse);
    }
  }

  /**
   * Supprime une réaction d'un commentaire
   */
  async handleRemoveReaction(
    socket: Socket,
    data: { commentId: string; postId: string; emoji: string },
    callback?: AckOf<'comment:reaction-remove'>
  ): Promise<void> {
    try {
      const schemaValidation = validateSocketEvent(SocketCommentReactionRemoveSchema, data);
      if (schemaValidation.success === false) {
        if (callback) callback({ success: false, error: schemaValidation.error });
        return;
      }
      const validated = schemaValidation.data;

      const userIdOrToken = this.socketToUser.get(socket.id);
      if (!userIdOrToken) {
        const errorResponse: AckResponseOf<'comment:reaction-remove'> = {
          success: false,
          error: 'User not authenticated',
        };
        if (callback) callback(errorResponse);
        return;
      }

      const userResult = getConnectedUser(userIdOrToken, this.connectedUsers);
      const user = userResult?.user;
      const userId = userResult?.realUserId || userIdOrToken;
      const isAnonymous = user?.isAnonymous || false;

      if (isAnonymous) {
        const errorResponse: AckResponseOf<'comment:reaction-remove'> = {
          success: false,
          error: 'Only registered users can react',
        };
        if (callback) callback(errorResponse);
        return;
      }

      // #22036 — le seau se dépense ici et se REND dans la branche idempotente
      // ci-dessous (rien n'a changé dans la base), borné par l'allocation de
      // rejeu. Un geste REFUSÉ, lui, ne rend rien.
      const budget = await spendReactionBudget({
        limiter: reactionRateLimiter,
        actorKey: userId,
        budget: COMMENT_REACTION_RATE_LIMIT,
        replayAllowance: COMMENT_REACTION_REPLAY_ALLOWANCE,
      });
      const rateLimitAllowed = budget.allowed;
      if (!rateLimitAllowed) {
        this.logger.warn('[CommentReactionHandler] comment:reaction-remove rate limit exceeded', { userId, commentId: validated.commentId });
        if (callback) callback({ success: false, error: 'Rate limit exceeded' });
        return;
      }

      // Retirer reste une interaction avec le fil — même garde que la pose.
      // `interact-undo` : défaire SA réaction reste permis (#20721), donc ce
      // régime n'interroge pas la loi des auteurs du fil — la divergence est
      // NOMMÉE au site d'appel, là où c'était un appel manquant à remarquer.
      const thread = await admitCommentThread(this.prisma, validated.commentId, userId, 'interact-undo');
      if (!thread) {
        this.logger.warn('[CommentReactionHandler] comment:reaction-remove denied (visibility)', { userId, commentId: validated.commentId });
        if (callback) callback({ success: false, error: 'Comment not found' });
        return;
      }
      // Symétrique de la pose : room ET payload portent le post du COMMENTAIRE,
      // jamais l'id du payload (rationale complet dans `handleAddReaction`). Un
      // retrait mal adressé est pire qu'un ajout mal adressé : les lecteurs
      // gardent une réaction qui n'existe plus, et rien ne la rattrape tant
      // qu'ils ne refetchent pas le fil entier.
      const postId = thread.postId;

      const removed = await this.commentReactionService.removeReaction({
        commentId: validated.commentId,
        userId,
        emoji: validated.emoji,
      });

      if (!removed) {
        // Idempotent: the reaction is already absent — the caller's desired
        // end-state is achieved. Reply success (no broadcast, nothing changed)
        // instead of an error, which the client would treat as a failed un-react
        // and roll the optimistic removal back, re-showing a reaction that is
        // gone. Mirrors ReactionHandler.handleReactionRemove (message reactions).
        //
        // SANS `data`, et c'est la règle « ACK == broadcast » appliquée à la
        // lettre : rien n'a changé, donc AUCUN `updateEvent` n'est diffusé, donc
        // il n'y a rien à refléter dans l'accusé. Ce site portait
        // `{ message: 'Reaction already absent' }` — une phrase anglaise que le
        // décodeur iOS de `Socket*ReactionUpdateEvent` rejette, sur le chemin
        // que déclenche exactement le double-tap qu'un accusé idempotent existe
        // pour absorber. Les deux autres familles portaient la même, recopiée du
        // même endroit ; c'est la porte typée (`AckOf<…>`) qui les a nommées.
        //
        // **MAIS L'EXEMPTION DU RETRAIT N'EST PAS UNE EXEMPTION D'ORACLE**
        // (#21496). Ce chemin n'a pas de porte de séparation, par décision du
        // porteur : « retirer SA réaction reste permis ». Elle ne dit pas
        // « répondre à qui n'a rien posé reste permis ». Or les deux accusés
        // distinguaient « fil absent ou hors audience » (`success: false`) de
        // « rien à retirer » (`success: true`) : un lecteur séparé y lisait UN
        // BIT par requête — ce commentaire existe-t-il encore, sur un post qui
        // m'est ouvert ?
        //
        // LA GARDE NE SE POSE PLUS ICI, ET C'EST MIEUX : `admitCommentThread`
        // en mode `interact-undo` (`services/posts/commentThreadGate.ts`) la
        // pose en PRÉCONDITION, plus haut — un lecteur séparé n'est admis que
        // s'il a RÉELLEMENT une réaction à défaire (`hasOwnReaction`). Cette
        // branche n'est donc atteignable que par un lecteur NON séparé, et une
        // seconde lecture du blocage y serait morte autant que coûteuse. Le
        // bit disparaît au même endroit que l'admission, pas après elle.
        //
        // #22036 — et le jeton se rend : rien n'a été retiré, donc rien n'a été
        // écrit. Borné par l'allocation de rejeu.
        await budget.rendre();
        if (callback) callback({ success: true });
        return;
      }

      const updateEvent = await this.commentReactionService.createUpdateEvent(
        validated.commentId,
        validated.emoji,
        'remove',
        userId,
        postId
      );

      // Contrat ACK == broadcast (voir handleAddReaction) : on renvoie l'`updateEvent`,
      // identique au broadcast `comment:reaction-removed`, au lieu d'un simple {message}.
      const servedToActor = await this.updateEventServedTo(userId, updateEvent);
      const successResponse: AckResponseOf<'comment:reaction-remove'> = {
        success: true,
        data: servedToActor,
      };
      if (callback) callback(successResponse);

      /* C'est CE chemin qui rend l'exclusion de l'AUTEUR nécessaire (#20236) :
         sa porte `threadContentAuthorsSeparatedFrom` ne vaut que sur sa branche SANS
         EFFET (#21496) et jamais sur un retrait réel — retirer sa réaction
         reste permis après un blocage, par décision écrite — donc l'auteur se
         voyait annoncer l'activité de qui il a bloqué. Et le ROSTER rejoint les
         sujets (#20337), ce qui impose de lire APRÈS `createUpdateEvent`. */
      const separated = await this.separationAround(userId, thread.authorId, this.rosterOf(updateEvent));

      if (separated !== null) {
        this.commentActivityAudience(postId, thread.authorId, separated).emit(SERVER_EVENTS.COMMENT_REACTION_REMOVED, updateEvent);
        this.emitToActor(userId, SERVER_EVENTS.COMMENT_REACTION_REMOVED, servedToActor);
      }

      // Le symétrique du `_createCommentReactionNotification` du chemin
      // d'ajout. Le retrait couvre les DEUX familles que le commentaire
      // produit — `comment_reaction` (ce handler) et `comment_like` (la route
      // REST) — parce qu'il filtre sur les deux chemins d'id : quel que soit
      // le transport qui a posé la réaction, celui qui la défait la retire.
      void retractReactionNotifications(
        this.prisma,
        { subject: { kind: 'comment', id: validated.commentId, recipientId: thread.authorId }, actorId: userId, emoji: validated.emoji },
        this.notificationService
      ).catch(err => this.logger.error('comment reaction notification retraction failed', err, { commentId: validated.commentId }));
    } catch (error: unknown) {
      this.logger.error('Failed to remove comment reaction', error, { userId: this.socketToUser.get(socket.id) });
      const errorResponse: AckResponseOf<'comment:reaction-remove'> = {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to remove reaction',
      };
      if (callback) callback(errorResponse);
    }
  }

  /**
   * Synchronise les réactions d'un commentaire
   */
  async handleRequestSync(
    socket: Socket,
    data: { commentId: string },
    callback?: AckOf<'comment:reaction-request-sync'>
  ): Promise<void> {
    try {
      // Validate at the socket boundary like every sibling method — otherwise a
      // malformed payload reaches `CommentReactionService.validateCommentId`, whose
      // error-message template dereferences `commentId.substring(...)` and throws
      // an opaque `TypeError` instead of the intended clean validation error.
      const schemaValidation = validateSocketEvent(SocketCommentReactionRequestSyncSchema, data);
      if (schemaValidation.success === false) {
        if (callback) callback({ success: false, error: schemaValidation.error });
        return;
      }
      const validated = schemaValidation.data;

      const userIdOrToken = this.socketToUser.get(socket.id);
      if (!userIdOrToken) {
        const errorResponse: AckResponseOf<'comment:reaction-request-sync'> = {
          success: false,
          error: 'User not authenticated',
        };
        if (callback) callback(errorResponse);
        return;
      }

      const userResult = getConnectedUser(userIdOrToken, this.connectedUsers);
      const userId = userResult?.realUserId || userIdOrToken;

      const syncAllowed = await reactionRateLimiter.checkLimit(userId, COMMENT_SYNC_RATE_LIMIT);
      if (!syncAllowed) {
        if (callback) callback({ success: false, error: 'Rate limit exceeded' });
        return;
      }

      // Synchroniser, c'est LIRE le fil : même audience que le lire
      // (`canUserConsumePost` — amis ∪ contacts DM), celle que `handleJoinPost`
      // applique déjà pour laisser entrer dans la room. Ses deux frères
      // (`handleAddReaction`, `handleRemoveReaction`) gardaient leur accès ;
      // celui-ci ne gardait rien, alors qu'il rend PLUS que le broadcast :
      // `CommentReactionSync` porte les `userIds` de chaque réacteur. Un
      // `commentId` suffisait donc à obtenir le roster nominatif d'un
      // commentaire sur un post PRIVATE dont on n'est pas l'audience.
      //
      // Audience de CONSOMMATION, pas d'INTERACTION : un contact DM non-ami lit
      // légitimement le fil (cf. `postVisibility.ts` § `canUserConsumePost`) —
      // le gater sur les amis stricts en ferait un 404, ce que la lecture REST
      // du même fil n'impose pas.
      // La liste nominative des réactions d'un commentaire d'un auteur séparé
      // ne se sert pas plus que le commentaire lui-même (#20216).
      const thread = await admitCommentThread(this.prisma, validated.commentId, userId, 'read');
      if (!thread) {
        this.logger.warn('[CommentReactionHandler] comment:reaction-sync denied (visibility)', { userId, commentId: validated.commentId });
        if (callback) callback({ success: false, error: 'Comment not found' });
        return;
      }

      const reactionSync = await this.commentReactionService.getCommentReactions({
        commentId: validated.commentId,
        currentUserId: userId,
      });

      const successResponse: AckResponseOf<'comment:reaction-request-sync'> = {
        success: true,
        data: await this.rosterServedTo(userId, reactionSync),
      };
      if (callback) callback(successResponse);
    } catch (error: unknown) {
      this.logger.error('Failed to sync comment reactions', error, { userId: this.socketToUser.get(socket.id) });
      const errorResponse: AckResponseOf<'comment:reaction-request-sync'> = {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to sync reactions',
      };
      if (callback) callback(errorResponse);
    }
  }

  /**
   * Crée une notification de réaction sur commentaire
   */
  private async _createCommentReactionNotification(
    commentId: string,
    postId: string,
    emoji: string,
    reactorUserId: string
  ): Promise<void> {
    // Fetch comment + post in parallel pour récupérer le contexte nécessaire
    // à un body riche : "[reactor] a réagi [emoji] à votre commentaire sur la
    // story de [story_author]" (spec user 2026-05-28 — la notif sommaire
    // actuelle « XXX » + emoji nu n'expose pas le contexte du commentaire).
    const [comment, post] = await Promise.all([
      this.prisma.postComment.findUnique({
        where: { id: commentId },
        select: { authorId: true, content: true, metadata: true },
      }),
      this.prisma.post.findUnique({
        where: { id: postId },
        select: {
          type: true,
          author: { select: { displayName: true, username: true } },
        },
      }),
    ]);

    if (!comment?.authorId) return;

    const postAuthorName = post?.author?.displayName?.trim()
      || post?.author?.username?.trim()
      || '';

    this.notificationService
      .createCommentReactionNotification({
        commentAuthorId: comment.authorId,
        reactorUserId,
        commentId,
        postId,
        reactionEmoji: emoji,
        commentPreview: comment.content ?? '',
        commentSticker: stickerFromMetadata(comment.metadata),
        postAuthorName,
        // Forward the real post type (mirror PostReactionHandler) so a reaction on a
        // comment under a REEL/STATUS keeps its entity typing instead of collapsing to POST.
        postType: post?.type,
      })
      .catch((error) => {
        this.logger.error('[CommentReactionHandler] Failed to create comment reaction notification', error, { reactorUserId, commentId, postId, emoji });
      });
  }
}
