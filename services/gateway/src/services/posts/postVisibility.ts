/**
 * Post visibility ACL helper
 *
 * Shared between CommentReactionHandler and PostReactionHandler (and any future
 * handler that needs to gate access by post visibility).
 */

import { NOT_YET_ACCEPTED } from '../messaging/messageRequests';
import { snapshotAuthorNotSeparated } from './separatedCompanions';
import { USABLE_ACCOUNT_WHERE } from '../relations/usableAccount';
import { PrismaClient, PostType, PostVisibility } from '@meeshy/shared/prisma/client';
import { sanitizeEmoji } from '@meeshy/shared/types/reaction';
import { isValidObjectId } from '@meeshy/shared/utils/object-id';
import { doUsersShareCommunity, isCommunityReadableBy } from './communityVisibility';
import { doUsersShareDirectConversation } from './directContactVisibility';
import { verdictFor } from './referenceAccess';
import { NOT_DELETED } from './softDelete';
import { amitieAcceptee } from '../friendship';
import { isBlockedWithAny } from '../../utils/blocking';
import { postCircleAudienceFeature } from '@meeshy/shared/utils/relation-levels';
import { pairAccess, type PairAccessDb } from '../relations/pairAccess';

export type PostVisibilityRecord = {
  /**
   * L'id du post lui-même. Il fait partie de la tranche ACL depuis que le
   * verdict de CONSOMMATION interroge les références (`includeReferenced`) :
   * sans lui, la branche chercherait une référence sur `undefined` et
   * refuserait tout le monde en silence.
   */
  id: string;
  authorId: string;
  visibility: PostVisibility;
  visibilityUserIds: string[];
  /**
   * L'échéance du contenu, `null` quand il est permanent. Elle fait partie de
   * la tranche ACL depuis que la branche des RÉFÉRENCES lit un droit QUI SE
   * DÉPENSE : passée l'expiration, être nommé ne vaut plus qu'une fenêtre de
   * 24 h, et sans cette date la branche ne saurait pas que le décompte a
   * commencé.
   *
   * REQUISE, et non optionnelle par défaut `null` : une garde qu'on désarme en
   * oubliant un champ n'est pas une garde — l'oubli ferait passer tout contenu
   * pour perpétuel, donc tout droit éteint pour intact.
   */
  expiresAt: Date | null;
  /**
   * La communauté où le post est publié, `null` hors communauté. REQUISE pour la
   * même raison qu'`expiresAt` : une audience `COMMUNITY` rattachée ne se lit que
   * par les membres de CETTE communauté (#16892) ; l'oublier rouvrirait la règle
   * « co-membre de n'importe quelle communauté de l'auteur ».
   */
  communityId: string | null;
};

/**
 * Les seuls délégués Prisma qu'une décision d'ACL touche. `Pick` plutôt que
 * `PrismaClient` entier, pour la raison écrite dans `postAudience.ts` : un
 * appelant qui ne porte qu'une tranche du client doit pouvoir la passer sans
 * `as PrismaClient` — l'assertion sur un sous-type structurel est exactement ce
 * que ce dépôt refuse.
 */
export type PostAclPrisma = Pick<
  PrismaClient,
  'post' | 'postComment' | 'friendRequest' | 'userRelation' | 'community' | 'communityMember' | 'participant' | 'postMention' | 'user' | 'storyHighlight'
>;

/**
 * Les CERCLES d'un lecteur, pour le filtre de liste (#13931) : les auteurs dont le
 * niveau effectif avec lui atteint AU MOINS Connaissance, Proche, Sang. Un auteur
 * Sang figure donc dans les trois listes — c'est ce qui rend les branches du
 * filtre indépendantes (`ACQUAINTANCES` ⊇ `CLOSE` ⊇ `BLOOD` côté lecteur).
 *
 * Vide par défaut : un appelant qui ne les fournit pas ne sert AUCUNE audience de
 * cercle (fail-closed), jamais « tous les amis ».
 */
export type PostCircles = {
  readonly acquaintance: readonly string[];
  readonly close: readonly string[];
  readonly blood: readonly string[];
};

export const NO_POST_CIRCLES: PostCircles = { acquaintance: [], close: [], blood: [] };

/**
 * G5 — canonical Prisma OR-filter for post visibility, the single source both
 * PostFeedService and PostService import (they used to carry private copies;
 * drift between them = documented leak/hole risk).
 *
 * `audienceIds` is the FRIENDS/EXCEPT audience and is intentionally a
 * parameter. Both call sites — `PostFeedService.buildVisibilityFilter` (feed)
 * and `PostService.buildVisibilityFilter` (single-post fetch + view recording)
 * — now pass friends ∪ DM-contacts, so what a viewer can SEE and what they can
 * be RECORDED as having viewed are one audience (story-sota §4 divergence
 * resolved: a DM-contact who can open a story now also registers as a viewer).
 *
 * ASYMÉTRIE VOLONTAIRE voir ⊇ interagir : ce filtre (ce qu'un viewer peut VOIR
 * / dont la vue est ENREGISTRÉE) admet friends ∪ DM-contacts, tandis que
 * l'audience d'INTERACTION (RÉAGIR / COMMENTER) reste amis stricts. C'est un
 * choix produit (décision 2026-07-08) — les deux ne sont PAS identiques ; ne pas
 * « réaligner » l'un sur l'autre sans re-décider l'ACL d'interaction.
 *
 * UNE exception, redécidée le 2026-12-30 (#26885) : qui voit une STORY peut y
 * RÉAGIR — `resolveReactionTarget`. Commenter une story, et réagir à toute autre
 * publication, gardent les amis stricts.
 *
 * Les deux côtés de l'asymétrie ont chacun leur verdict unitaire en bas de
 * fichier — `canUserConsumePost` et `canUserInteractWithPost` — et c'est par
 * eux que passent les points d'entrée. Ce filtre ne sert qu'aux requêtes de
 * LISTE (feed, post unique) qui ne peuvent pas trancher post par post.
 *
 * Le côté CONSOMMATION a une troisième forme, pour juger un LOT de candidats
 * arbitraires en une requête bornée : `filterPostConsumers` (`postAudience.ts`),
 * qui garde les notifications de mention. Trois formes, une seule audience —
 * l'accord des deux formes unitaire/lot est verrouillé cas par cas dans
 * `__tests__/unit/services/posts/postAudienceConsumption.test.ts`.
 */
/**
 * `blockedAuthorIds` — LE BLOCAGE, DANS LES DEUX SENS (#7184).
 *
 * La branche `{ visibility: PUBLIC }` ci-dessous n'a AUCUNE contrainte
 * d'auteur, et `PUBLIC` est le défaut Prisma (`schema.prisma:3307`) : c'est par
 * elle, et elle seule, que le contenu d'une personne qui avait bloqué le
 * lecteur continuait de passer — publications, réels et stories. Mesuré avant
 * ce lot : le mot `block` n'apparaissait pas une fois dans ce fichier.
 *
 * L'exclusion se pose donc AU-DESSUS du `OR`, jamais dans une de ses branches :
 * la poser sur `FRIENDS` aurait laissé `PUBLIC` grand ouvert, et le défaut
 * aurait survécu à son propre correctif.
 *
 * **La SYMÉTRIE est juste ici, et elle ne l'est pas sur le profil.** La garde
 * jumelle (`routes/users/profile-block-gate.ts`) sert encore la fiche d'une
 * personne que J'AI bloquée, parce que c'est de là qu'on débloque. Le contenu
 * veut l'inverse : bloquer, c'est d'abord ne plus voir ce que l'autre publie.
 * Les appelants résolvent donc `blockedIdsAroundViewer`
 * (`services/ContactDirectoryService.ts:194`), qui confond les deux directions
 * à dessein.
 *
 * La forme ne change QUE lorsqu'il y a quelque chose à écarter : un
 * `notIn: []` ne garde rien et coûterait un niveau d'imbrication à chaque plan
 * de requête, pour l'écrasante majorité des lecteurs qui n'ont bloqué
 * personne. Tous les appelants posent déjà ce fragment dans un `AND` parent,
 * où un `AND` imbriqué est légal.
 */
export function buildPostVisibilityOrFilter(
  viewerId: string,
  audienceIds: string[],
  communityCoMemberIds: string[] = [],
  blockedAuthorIds: readonly string[] = [],
  circles: PostCircles = NO_POST_CIRCLES,
  readableCommunityIds: readonly string[] = []
) {
  const audience = {
    OR: [
      { authorId: viewerId },
      { visibility: PostVisibility.PUBLIC },
      {
        visibility: PostVisibility.COMMUNITY,
        authorId: { in: communityCoMemberIds },
        OR: [{ communityId: null }, { communityId: { isSet: false } }],
      },
      { visibility: PostVisibility.FRIENDS, authorId: { in: audienceIds } },
      { visibility: PostVisibility.EXCEPT, authorId: { in: audienceIds }, NOT: { visibilityUserIds: { has: viewerId } } },
      { visibility: PostVisibility.ONLY, visibilityUserIds: { has: viewerId } },
      { visibility: PostVisibility.ACQUAINTANCES, authorId: { in: [...circles.acquaintance] } },
      { visibility: PostVisibility.CLOSE, authorId: { in: [...circles.close] } },
      { visibility: PostVisibility.BLOOD, authorId: { in: [...circles.blood] } },
      { visibility: PostVisibility.COMMUNITY, communityId: { in: [...readableCommunityIds] } },
    ],
  };
  if (blockedAuthorIds.length === 0) return audience;
  return { AND: [audience, { authorId: { notIn: [...blockedAuthorIds] } }, snapshotAuthorNotSeparated(blockedAuthorIds)] };
}

/**
 * Checks whether `userId` is allowed to see `post` based on its visibility setting.
 *
 * PUBLIC    → everyone
 * COMMUNITY → posted in a community: its active members and its creator (#16892);
 *              otherwise: members sharing at least one community with the author
 * FRIENDS   → post author + accepted friends of author
 * ACQUAINTANCES / CLOSE / BLOOD → author + effective level (minimum of both grants)
 *              of at least Connaissance / Proche / Sang — never a DM contact (#13931)
 * PRIVATE   → author only
 * ONLY      → userId must be in visibilityUserIds
 * EXCEPT    → userId must NOT be in visibilityUserIds, AND must be a friend
 *
 * `options.includeDirectContacts` élargit la seule branche FRIENDS/EXCEPT à
 * l'audience de CONSOMMATION du feed (amis ∪ contacts DM). C'est le paramètre
 * qui rend EXÉCUTABLE l'asymétrie « voir ⊇ interagir » documentée en tête de
 * fichier, au lieu de la laisser en prose : les deux verdicts nommés
 * ci-dessous (`canUserConsumePost` / `canUserInteractWithPost`) ne diffèrent
 * que par lui. Ne pas l'appeler directement depuis un point d'entrée — passer
 * par le verdict nommé d'après ce qu'il autorise.
 *
 * `options.includeReferenced` garde de la même façon la branche des
 * RÉFÉRENCES : être nommé dans un contenu l'ouvre, mais ne donne pas le droit
 * d'y réagir ni d'y commenter.
 *
 * ORDRE DES TROIS QUESTIONS, et il porte tout le sens :
 *
 *  1. l'auteur — gratuit, aucune requête ;
 *  2. l'audience ORDINAIRE — celle que le post déclare ;
 *  3. la RÉFÉRENCE — la voie de secours, et elle seule.
 *
 * La référence en DERNIER, pas en premier. La consulter d'abord faisait payer
 * une lecture de `PostMention` à chaque lecteur légitime de chaque fil de
 * commentaires — jusque sur un post PUBLIC, où aucune référence ne peut
 * changer le verdict. Elle ne coûte désormais une requête qu'à qui l'audience
 * vient de refuser, c'est-à-dire à la population qu'elle existe pour admettre.
 */
export async function canUserViewPost(
  prisma: PostAclPrisma,
  post: PostVisibilityRecord,
  userId: string,
  options: {
    includeDirectContacts?: boolean;
    includeReferenced?: boolean;
    /** Horloge de la fenêtre de référence — injectable pour la border au test. */
    now?: Date;
  } = {}
): Promise<boolean> {
  if (post.authorId === userId) return true;

  if (await matchesPostAudience(prisma, post, userId, options)) return true;

  // PRIVATE l'emporte sur la référence — et c'est la SEULE visibilité dans ce
  // cas. La branche traverse FRIENDS, EXCEPT, ONLY et COMMUNITY parce que
  // l'auteur vient précisément d'y nommer quelqu'un ; PRIVATE dit autre chose,
  // et le dit après : « moi seul ». Basculer un contenu en archive personnelle
  // doit le refermer sur tout le monde, y compris sur les personnes qu'il
  // continue de nommer.
  if (post.visibility === PostVisibility.PRIVATE) return false;

  if (options.includeReferenced !== true) return false;
  return isReferenceStillOpen(prisma, post, userId, options.now ?? new Date());
}

/**
 * L'audience que le post DÉCLARE — sans la voie des références.
 *
 * Extraite pour que l'ordre des trois questions se lise dans
 * {@link canUserViewPost} plutôt que de se deviner entre un `if` et un
 * `switch` qui rendent tous deux un verdict final.
 */
async function matchesPostAudience(
  prisma: PostAclPrisma,
  post: PostVisibilityRecord,
  userId: string,
  options: { includeDirectContacts?: boolean }
): Promise<boolean> {
  switch (post.visibility) {
    case PostVisibility.PUBLIC:
      return true;

    case PostVisibility.PRIVATE:
      return false;

    case PostVisibility.ONLY:
      return post.visibilityUserIds.includes(userId);

    case PostVisibility.COMMUNITY:
      return post.communityId
        ? isCommunityReadableBy(prisma, post.communityId, userId)
        : doUsersShareCommunity(prisma, post.authorId, userId);

    case PostVisibility.ACQUAINTANCES:
    case PostVisibility.CLOSE:
    case PostVisibility.BLOOD:
      return circleAudienceAdmits(prisma, post.authorId, userId, post.visibility);

    case PostVisibility.FRIENDS:
    case PostVisibility.EXCEPT: {
      // EXCEPT exclut nommément AVANT toute lecture du graphe : un utilisateur
      // sur la liste noire est refusé quelle que soit la relation, donc
      // interroger l'amitié (puis les DM) ne changerait pas le verdict.
      if (post.visibility === PostVisibility.EXCEPT && post.visibilityUserIds.includes(userId)) {
        return false;
      }
      // L'état du compte se juge comme dans les cercles (`pairAccess`) et comme dans
      // l'admission d'un lot (`filterPostConsumers`) : un auteur ou un lecteur parti
      // ferme Amis et Sauf (#20806).
      if (!(await bothAccountsUsable(prisma, post.authorId, userId))) return false;
      if (await amitieAcceptee(prisma, post.authorId, userId)) return true;
      // Le contact DM n'est consulté qu'en second — l'amitié est le cas
      // dominant et coûte une seule requête bornée.
      return options.includeDirectContacts === true
        && doUsersShareDirectConversation(prisma, post.authorId, userId);
    }

    default:
      return false;
  }
}

/**
 * L'auteur ET le lecteur sont-ils des comptes utilisables, sous `USABLE_ACCOUNT_WHERE` —
 * la même lecture que `filterPostConsumers` ? Une lecture en échec rend `false`.
 */
async function bothAccountsUsable(prisma: PostAclPrisma, authorId: string, viewerId: string): Promise<boolean> {
  try {
    const rows = await prisma.user.findMany({
      where: { id: { in: [authorId, viewerId] }, ...USABLE_ACCOUNT_WHERE },
      select: { id: true },
    });
    const usable = new Set(rows.map((row) => row.id));
    return usable.has(authorId) && usable.has(viewerId);
  } catch {
    return false;
  }
}

/**
 * La LOI (`resolveRelationAccess`) admet-elle `viewerId` à l'audience de cercle
 * `visibility` de l'auteur ? Le seul verdict unitaire des cercles : le niveau effectif
 * (le minimum des deux accords, RG-01), le blocage et, entre deux comptes de l'équipe,
 * le privilège sans lien (#16623) y sont jugés ensemble, sans contact de message direct
 * et sans comparaison de niveaux écrite ici (garde `relation-access-single-site-guard`).
 * Une valeur qui n'est pas un cercle, ou une lecture en échec, ne donne jamais accès.
 */
export async function circleAudienceAdmits(
  prisma: PairAccessDb,
  authorId: string,
  viewerId: string,
  visibility: string
): Promise<boolean> {
  const feature = postCircleAudienceFeature(visibility);
  if (!feature) return false;
  try {
    return (await pairAccess(prisma, { feature, viewerId, targetId: authorId })).allowed;
  } catch {
    return false;
  }
}

/**
 * Le lecteur est-il nommé dans ce post, ET son droit vaut-il encore ?
 *
 * Les deux questions n'en font qu'une, et une seule requête : tester
 * l'EXISTENCE de la ligne ouvrait tout ce que ce fichier garde à un droit déjà
 * dépensé. La consommation ne détruit pas la ligne — la détruire fausserait
 * l'inbox `/mentions`, les compteurs et l'affinité de recommandation — elle
 * pose `expiredViewAt`, donc l'existence ne prouve plus rien. Alice, nommée
 * dans une story FRIENDS expirée depuis deux jours, recevait `consumed` sur
 * `GET /posts/:id` et le fil ENTIER sur `GET /posts/:id/comments`.
 *
 * La règle de fenêtre elle-même n'est pas recopiée ici : `verdictFor`
 * (`referenceAccess.ts`) en est la seule écriture, partagée avec le verdict
 * unitaire de la charge utile et avec la résolution groupée du tray.
 *
 * Une lecture en échec rend `false` — jamais une ouverture. Le `try` couvre
 * l'accès au délégué lui-même, pas seulement la promesse : un appelant qui ne
 * porte qu'une tranche du client Prisma ne doit pas transformer un refus
 * d'audience en erreur.
 */
async function isReferenceStillOpen(
  prisma: PostAclPrisma,
  post: PostVisibilityRecord,
  userId: string,
  now: Date,
): Promise<boolean> {
  try {
    const reference = await prisma.postMention.findUnique({
      where: { post_user_mention_unique: { postId: post.id, mentionedUserId: userId } },
      select: { expiredViewAt: true },
    });
    if (reference === null) return false;
    return verdictFor(post.expiresAt, reference.expiredViewAt, now) === 'granted';
  } catch {
    return false;
  }
}

/**
 * La tranche minimale d'un post qui suffit à trancher son ACL. Le `deletedAt`
 * vit dans le `where` des chargeurs ci-dessous, pas dans le verdict : un post
 * supprimé n'a pas d'audience, il n'existe pas.
 */
const POST_ACL_SELECT = {
  id: true,
  authorId: true,
  visibility: true,
  visibilityUserIds: true,
  expiresAt: true,
  communityId: true,
} as const;

/**
 * Charge la tranche ACL d'un post. `null` si le post est absent OU supprimé —
 * les deux cas sont volontairement indiscernables, comme dans
 * `PostService.recordMediaDownloads` : distinguer révélerait l'existence d'un
 * post que l'appelant n'a pas le droit de voir.
 */
export async function loadPostAcl(
  prisma: PostAclPrisma,
  postId: string,
): Promise<PostVisibilityRecord | null> {
  const post = await prisma.post.findFirst({
    where: { id: postId, deletedAt: NOT_DELETED },
    select: POST_ACL_SELECT,
  });
  return post ?? null;
}

/**
 * Charge la tranche ACL du post PORTANT `commentId`, et rend son identifiant
 * réel.
 *
 * Les routes du fil sont montées sous `/posts/:postId/comments/:commentId/…`
 * mais n'adressent le commentaire que par `commentId` — un appelant peut donc
 * annoncer le `postId` d'un post public tout en visant le commentaire d'un post
 * privé. Résoudre le post DEPUIS le commentaire ferme cet écart : l'id d'URL
 * n'est jamais cru, il n'est plus qu'un segment de chemin.
 */
export async function loadCommentPostAcl(
  prisma: PostAclPrisma,
  commentId: string,
): Promise<CommentThreadAcl | null> {
  const comment = await prisma.postComment.findFirst({
    where: { id: commentId, deletedAt: NOT_DELETED },
    select: { postId: true, authorId: true, post: { select: { ...POST_ACL_SELECT, isQuote: true, repostOfId: true, originalRepostOfId: true, snapshotAuthorId: true } } },
  });
  if (!comment?.post) return null;
  return { postId: comment.postId, authorId: comment.authorId, post: comment.post };
}

/**
 * Le post qui porte un commentaire, et ce qui dit s'il est une republication simple.
 * `authorId` est l'auteur du COMMENTAIRE (#20216) : une action sur un commentaire
 * se refuse à qui un blocage sépare de LUI ou de l'auteur du post (#20721) —
 * `threadContentAuthorsSeparatedFrom` lit les deux.
 */
export type CommentThreadAcl = {
  readonly postId: string;
  readonly authorId?: string | null;
  readonly post: PostVisibilityRecord & {
    readonly isQuote?: boolean;
    readonly repostOfId?: string | null;
    readonly originalRepostOfId?: string | null;
    /**
     * L'auteur d'ORIGINE d'un contenu COPIÉ, qui survit au détachement de la
     * source éphémère (#14247). Présent dans cette tranche depuis #20721 bis :
     * avec `repostOfId` et `originalRepostOfId`, il dit si ce fil PORTE le
     * contenu de quelqu'un d'autre — et c'est ce qui décide d'interroger la loi
     * des auteurs portés, ou de n'en rien faire sur une publication ordinaire.
     */
    readonly snapshotAuthorId?: string | null;
  };
};

/**
 * Le fil d'un commentaire est-il ouvert à cet acteur, en LECTURE ? Le post qui
 * le porte d'abord ; s'il est une REPUBLICATION SIMPLE — qui a son propre fil
 * depuis #9584 —, son original aussi : c'est la règle des republications, celle
 * de `resolveConsumptionTarget` (un original illisible ou supprimé ferme le fil
 * de ses republications ; une republication d'éphémère garde sa vie propre).
 */
export async function canUserConsumeThread(prisma: PostAclPrisma, thread: CommentThreadAcl, userId?: string): Promise<boolean> {
  return (await canUserConsumePost(prisma, thread.post, userId)) && isRepostRootOpen(prisma, thread.post, userId, canUserConsumePost);
}

/** Le même fil, en INTERACTION (amis stricts sur la republication ET sur l'original). */
export async function canUserInteractWithThread(prisma: PostAclPrisma, thread: CommentThreadAcl, userId?: string): Promise<boolean> {
  return (await canUserInteractWithPost(prisma, thread.post, userId)) && isRepostRootOpen(prisma, thread.post, userId, canUserInteractWithPost);
}

/**
 * Les options du verdict de CONSOMMATION. Un seul champ, et sa POLARITÉ est la
 * moitié de sa raison d'être (#20717).
 */
export type PostConsumptionOptions = {
  /**
   * Les auteurs dont un blocage sépare CE lecteur, déjà lus par l'appelant.
   *
   * Pour un appelant de LOT — `consumablePostAuthors`, appelé à chaque
   * défilement sur jusqu'à cinquante publications — lire la séparation par
   * publication rendrait N requêtes là où la question est posée UNE fois par
   * lecteur : c'est une lenteur, donc un bug (§ Roadmap, dimension 2). Il lit
   * donc l'ensemble une fois (`getBlockedUserIdsAmong`, deux requêtes bornées)
   * et le passe ici.
   *
   * **L'ABSENCE fait LIRE, elle ne désarme pas.** Ce n'est pas le « paramètre
   * dont l'absence désactive une garde » que le dépôt refuse (§ Une garde de
   * confidentialité se relit CHEZ ELLE) : la polarité est inversée — omettre
   * coûte une requête de plus, jamais une règle de moins. C'est le motif que
   * `feedVisibility.ts` emploie déjà pour la même valeur
   * (`separated !== undefined ? [...separated] : blockedIdsAroundViewer(…)`).
   *
   * Fourni, il doit venir d'une lecture FRAÎCHE : un verdict de lecture est une
   * AUTORISATION, et le cache de `separatedRooms.ts` déclare explicitement ne
   * servir que des AUDIENCES.
   */
  readonly separatedAuthorIds?: ReadonlySet<string>;
};

/**
 * Un blocage sépare-t-il ce lecteur de l'auteur ? FERMÉ sur l'échec, comme les
 * trois portes voisines (`commentHome`, `PostReactionService`,
 * `contentAuthorBlock`) : une lecture qui ne conclut pas refuse la lecture.
 *
 * L'auteur n'est jamais séparé de lui-même, et ce cas ne coûte AUCUNE requête —
 * la garde ne doit pas renchérir le chemin le plus fréquent de tous, celui où
 * quelqu'un relit son propre contenu.
 */
async function isSeparatedFromAuthor(
  prisma: PostAclPrisma,
  userId: string,
  authorId: string,
  known: ReadonlySet<string> | undefined,
): Promise<boolean> {
  if (authorId === userId) return false;
  if (known !== undefined) return known.has(authorId);
  return isBlockedWithAny(prisma, userId, [authorId]);
}

/**
 * A-t-il le droit de CONSOMMER ce post et le contenu qui y est attaché (lire
 * le fil de commentaires, les réponses) ?
 *
 * Audience = amis ∪ contacts DM, celle de `buildPostVisibilityOrFilter` — donc
 * exactement ce que le feed lui montre. Un contact DM non-ami qui voit une
 * story `FRIENDS` dans son feed doit pouvoir en lire les commentaires ; le
 * verdict d'interaction (amis stricts) le refuserait et transformerait un
 * lecteur légitime en 404.
 *
 * `userId` absent = visiteur non identifié : seul un post `PUBLIC` lui est
 * ouvert, et aucune requête de graphe n'est émise pour l'établir — un visiteur
 * sans compte n'a pas de blocage à lire non plus.
 *
 * ─── LE BLOCAGE SE POSE ICI, ET C'EST LE DOMICILE QUE LE DÉPÔT DÉSIGNE ───
 *
 * `viewerAudience.ts` écrit, depuis #7184, que le blocage des accès UNITAIRES
 * n'appartient pas au filtre de liste mais à cette fonction. Mesuré le
 * 2026-11-27 (#20717) : le délégataire ne le lisait pas. Une publication
 * `PUBLIC` d'un auteur qui avait bloqué le lecteur traversait tout ce que ce
 * verdict gouverne — `post:join` et sa salle temps réel, le décompte des
 * réactions, le fil de commentaires, le favori, l'impression, le partage, la
 * traduction et l'export d'un média, les réponses interactives, les
 * suggestions de mention, l'ingestion sociale v2, la réponse à une story et
 * l'éligibilité d'une notification — alors que les trois portes voisines
 * (commenter, réagir, republier) et le fil de LISTE l'appliquaient déjà.
 *
 * > Une délégation ÉCRITE se vérifie chez le DÉLÉGATAIRE. La phrase de #7184
 * > est vraie des deux côtés — le filtre ne pose pas la règle, et le domicile
 * > désigné ne l'a jamais reçue — ce qui est exactement la forme sous laquelle
 * > une règle devient invisible : chaque moitié renvoie à l'autre.
 *
 * ─── CE QUE CE VERDICT NE GOUVERNE PAS, ET QU'IL FAUT DIRE ICI ────────────
 *
 * **`PostService.getPostById`, `recordView`, `recordMediaDownloads`,
 * `recordEngagementBatch` et `deletePost` ne passent PAS par cette fonction**
 * (mesuré le 2026-11-27 : `PostService` n'importe d'ici que
 * `isEphemeralPostType` et `RepostPassage`). Ils se gardent par
 * `buildViewerVisibilityFilter` — qui lit la séparation et la pose dans son
 * filtre DEPUIS #20720, et dont la voie de secours par RÉFÉRENCE est fermée par
 * `resolveReferenceAccess`. `deletePost` reste sans règle de blocage, par
 * décision écrite chez lui : il exige l'auteur ou un rôle de plateforme et ne
 * lit aucune visibilité.
 *
 * Ce n'est pas une omission de l'énumération ci-dessus : c'est la raison pour
 * laquelle une énumération de portes ne se recopie pas depuis la phrase qui les
 * DÉLÈGUE. Le commentaire de `viewerAudience.ts` nomme ces trois accès comme
 * relevant de cette fonction ; il dit l'INTENTION, jamais l'état, et le lot qui
 * a fermé cette porte s'est lui-même trompé en le lisant.
 *
 * Il se pose AVANT l'audience : une séparation refuse quelle que soit la
 * visibilité, et il n'y a rien à apprendre du graphe d'un lien qu'un blocage
 * vient de couper.
 */
export async function canUserConsumePost(
  prisma: PostAclPrisma,
  post: PostVisibilityRecord,
  userId?: string,
  options: PostConsumptionOptions = {},
): Promise<boolean> {
  if (!userId) return post.visibility === PostVisibility.PUBLIC;
  if (await isSeparatedFromAuthor(prisma, userId, post.authorId, options.separatedAuthorIds)) return false;
  return canUserViewPost(prisma, post, userId, {
    includeDirectContacts: true,
    includeReferenced: true,
  });
}

/**
 * A-t-il le droit d'INTERAGIR avec ce post (commenter, liker un commentaire,
 * réagir) ?
 *
 * Audience = amis stricts. C'est la règle que ce fichier documente depuis
 * toujours — « `canUserViewPost` (amis stricts) garde RÉAGIR / COMMENTER » —
 * mais qu'aucune route du fil n'appliquait. L'asymétrie voir ⊇ interagir est un
 * choix produit (décision 2026-07-08) : ne pas réaligner l'un sur l'autre sans
 * re-décider l'ACL. La réaction à une STORY suit la lecture (#26885) :
 * `resolveReactionTarget`.
 */
export async function canUserInteractWithPost(
  prisma: PostAclPrisma,
  post: PostVisibilityRecord,
  userId?: string,
): Promise<boolean> {
  if (!userId) return false;
  return canUserViewPost(prisma, post, userId);
}

/**
 * Tranche ACL + redirection d'un post CANDIDAT à une interaction sociale
 * (like/réaction, commentaire). Porte, en plus de `PostVisibilityRecord`, les
 * champs qui décident SI ce post redirige vers sa racine — et `commentsDisabled`
 * (#3959), un PASSAGER qui ne participe à AUCUNE décision de redirection : il
 * évite au seul appelant qui en a besoin (`POST /posts/:postId/comments`) une
 * seconde requête sur la cible déjà résolue (racine d'un repost simple
 * comprise). Les appelants « like/réaction » l'ignorent simplement.
 */
export type PostRedirectRecord = PostVisibilityRecord & {
  id: string;
  type: PostType;
  isQuote: boolean;
  repostOfId: string | null;
  originalRepostOfId: string | null;
  commentsDisabled: boolean;
  /**
   * La REPUBLICATION SIMPLE que la redirection a traversée pour arriver ici
   * (#9584) — absente quand le post nommé est la cible elle-même. La résolution
   * vient d'en vérifier l'audience : une réaction qui l'emprunte la crédite
   * AUSSI, un commentaire s'y range (`commentHome`), sans seconde lecture.
   */
  redirectedFrom?: RepostPassage & { readonly commentsDisabled: boolean };
};

/**
 * Le post traversé par une redirection — ce qu'un crédit doit savoir de lui.
 * `type` range une réaction dans la série de son acte (#10389) ; absent, elle
 * n'en fait avancer aucune.
 */
export type RepostPassage = { readonly id: string; readonly authorId: string; readonly type?: string | null };

const POST_REDIRECT_SELECT = {
  id: true,
  authorId: true,
  visibility: true,
  visibilityUserIds: true,
  expiresAt: true,
  communityId: true,
  type: true,
  isQuote: true,
  repostOfId: true,
  originalRepostOfId: true,
  commentsDisabled: true,
} as const;

async function loadPostRedirectRecord(
  prisma: PostAclPrisma,
  postId: string,
): Promise<PostRedirectRecord | null> {
  const post = await prisma.post.findFirst({
    where: { id: postId, deletedAt: NOT_DELETED },
    select: POST_REDIRECT_SELECT,
  });
  return post ?? null;
}

/**
 * Charge la racine SANS filtrer `deletedAt` en `where` : décider si elle est
 * ÉPHÉMÈRE (`type`) doit rester possible même une fois soft-supprimée par
 * `ExpiredStoriesCleanupService` (~7j après l'expiry d'une STORY/STATUS) —
 * sinon un repost qui la source redeviendrait socialement mort au moment
 * précis où l'exclusion éphémère (voir `resolveRedirectTarget`) doit
 * continuer de s'appliquer (review task-9, critique #1). `deletedAt` est donc
 * vérifié manuellement plus bas, uniquement pour une racine qui s'avère NON
 * éphémère.
 */
async function loadPostRedirectRoot(
  prisma: PostAclPrisma,
  postId: string,
): Promise<(PostRedirectRecord & { deletedAt: Date | null }) | null> {
  const post = await prisma.post.findFirst({
    where: { id: postId },
    select: { ...POST_REDIRECT_SELECT, deletedAt: true },
  });
  return post ?? null;
}

/** STORY (21h) et STATUS (1h) : les deux types éphémères de `PostType`. */
export function isEphemeralPostType(type: PostType): boolean {
  return type === PostType.STORY || type === PostType.STATUS;
}

/**
 * Résout la cible RÉELLE d'une interaction sociale portée par `postId` : un
 * repost SIMPLE (`isQuote:false`, `repostOfId` renseigné) n'a pas de vie
 * sociale propre — sa cible est sa RACINE (`originalRepostOfId ??
 * repostOfId`), jamais le parent intermédiaire d'une chaîne de reposts. Une
 * CITATION (`isQuote:true`) ou un post qui n'est pas un repost garde sa
 * propre cible.
 *
 * POINT UNIQUE de cette redirection (chantier reposts cohérents & watermark,
 * tâche 9) : REST (`routes/posts/interactions.ts`, `routes/posts/comments.ts`)
 * et socket (`PostReactionHandler`) l'appellent tous les deux au lieu de
 * dupliquer la règle chacun de leur côté — un seul endroit décide qui gagne
 * un like/commentaire quand plusieurs reposts du même original coexistent.
 *
 * `verdict` sélectionne l'audience appliquée (`canUserInteractWithPost` pour
 * écrire/réagir, `canUserConsumePost` pour lire) — c'est la SEULE différence
 * entre `resolveInteractionTarget` et `resolveConsumptionTarget` ci-dessous.
 *
 * Renvoie `null` — refus indistinct, comme `loadPostAcl` — quand : le post
 * visé est absent/supprimé/invisible pour l'acteur, OU quand la racine d'un
 * repost simple est elle-même absente/supprimée/invisible pour lui. La
 * redirection ne doit JAMAIS outrepasser la visibilité de la racine : pas de
 * crédit silencieux sur un post que l'acteur ne peut pas voir.
 *
 * EXCLUSION ÉPHÉMÈRE (review task-9, critique #1) : quand la racine est une
 * STORY/STATUS, la redirection NE S'APPLIQUE PAS — le repost porte son propre
 * instantané (média/audio/storyEffects dupliqués à la création,
 * `PostService.repostPost` § isEphemeralSourceRepost, car la source expire
 * puis est nettoyée) et garde donc SA PROPRE vie sociale, jamais celle de la
 * racine. Sans cette exclusion : (a) chaque like/commentaire d'un repost de
 * story misroutait tant que la story vivait encore (broadcast
 * `story:reacted`/notifications typées story pour une action sur une carte de
 * FEED), et (b) le repost — pourtant PERMANENT et toujours affiché —
 * devenait socialement mort dès qu'`ExpiredStoriesCleanupService`
 * soft-supprimait la racine (~7j après expiry) : like/unlike/commentaire 404
 * pour toujours sur une carte encore visible côté client.
 */
async function resolveRedirectTarget(
  prisma: PostAclPrisma,
  postId: string,
  userId: string | undefined,
  verdict: PostVerdict,
): Promise<PostRedirectRecord | null> {
  // #6557 — un `postId` MALFORMÉ (jeton de mutation optimiste `cmid_<uuid>`,
  // id local `tmp_…`) est le même refus indistinct que « absent » ou « hors
  // audience », jamais une exception : Mongo ne l'ignore pas, il LÈVE
  // (`P2023 Malformed ObjectID`) avant qu'aucune règle d'audience ne se
  // prononce, et la route rendait un 500 là où GET/POST /posts/:postId/comments
  // et interactions.ts attendent un 404 `POST_NOT_FOUND`. Même garde que
  // `mayConsumePost` (postConsumptionGate.ts, #4044) — court-circuite AVANT
  // la requête, sans coûter d'aller-retour.
  if (!isValidObjectId(postId)) return null;

  const post = await loadPostRedirectRecord(prisma, postId);
  return post === null ? null : redirectLoadedPost(prisma, post, userId, verdict);
}

async function redirectLoadedPost(
  prisma: PostAclPrisma,
  post: PostRedirectRecord,
  userId: string | undefined,
  verdict: PostVerdict,
): Promise<PostRedirectRecord | null> {
  if (!(await verdict(prisma, post, userId))) return null;

  const rootId = simpleRepostRootId(post);
  if (rootId === null) return post;

  const root = await loadPostRedirectRoot(prisma, rootId);
  if (!root) return null;
  if (isEphemeralPostType(root.type)) return post;

  if (root.deletedAt != null || !(await verdict(prisma, root, userId))) return null;
  return { ...root, redirectedFrom: { id: post.id, authorId: post.authorId, type: post.type, commentsDisabled: post.commentsDisabled } };
}

type PostVerdict = (prisma: PostAclPrisma, post: PostVisibilityRecord, userId?: string) => Promise<boolean>;

type RepostShape = {
  readonly id: string;
  readonly isQuote?: boolean;
  readonly repostOfId?: string | null;
  readonly originalRepostOfId?: string | null;
};

/** La racine d'une republication SIMPLE (jamais le parent intermédiaire d'une chaîne), `null` sinon. */
export function simpleRepostRootId(post: RepostShape): string | null {
  if (post.isQuote || !post.repostOfId) return null;
  const rootId = post.originalRepostOfId ?? post.repostOfId;
  return rootId === post.id ? null : rootId;
}

/** La racine d'une republication simple est-elle ouverte à cet acteur ? Vrai pour tout autre post. */
async function isRepostRootOpen(
  prisma: PostAclPrisma,
  post: RepostShape,
  userId: string | undefined,
  verdict: PostVerdict,
): Promise<boolean> {
  const rootId = simpleRepostRootId(post);
  if (rootId === null) return true;
  const root = await loadPostRedirectRoot(prisma, rootId);
  if (!root) return false;
  if (isEphemeralPostType(root.type)) return true;
  return root.deletedAt == null && verdict(prisma, root, userId);
}

/** Redirection pour ÉCRIRE/RÉAGIR (like, réaction, commentaire) — amis stricts. */
export function resolveInteractionTarget(
  prisma: PostAclPrisma,
  postId: string,
  userId: string,
): Promise<PostRedirectRecord | null> {
  return resolveRedirectTarget(prisma, postId, userId, canUserInteractWithPost);
}

/** Redirection pour LIRE (fil de commentaires) — amis ∪ contacts DM. */
export function resolveConsumptionTarget(
  prisma: PostAclPrisma,
  postId: string,
  userId?: string,
): Promise<PostRedirectRecord | null> {
  return resolveRedirectTarget(prisma, postId, userId, canUserConsumePost);
}

/**
 * Redirection pour RÉAGIR : qui voit une STORY peut y réagir (#26885, décision
 * du porteur du 2026-12-30). Tout autre contenu garde les amis stricts de
 * {@link resolveInteractionTarget}, jugés d'abord. Une publication que SON AUTEUR
 * partage en story se touche par cette story ; celle d'un autre garde sa règle.
 * Une demande de message en attente ne fait pas un contact ; être nommé suffit.
 * L'échéance se lit comme pour la salle ({@link resolveRoomTarget}).
 */
export async function resolveReactionTarget(
  prisma: PostAclPrisma,
  postId: string,
  userId: string,
): Promise<PostRedirectRecord | null> {
  if (!isValidObjectId(postId)) return null;
  const post = await loadPostRedirectRecord(prisma, postId);
  if (post === null) return null;
  const open = await redirectLoadedPost(prisma, post, userId, canUserInteractWithPost);
  if (open !== null || post.type !== PostType.STORY) return open;
  const seen = await redirectLoadedPost(prisma, post, userId, roomVerdict(new Date()));
  if (seen === null) return null;
  if (seen.authorId !== post.authorId && !(await canUserInteractWithPost(prisma, seen, userId))) return null;
  if (!(await awaitsMessageRequest(prisma, post.authorId, userId))) return seen;
  return redirectLoadedPost(prisma, post, userId, openWithoutConversation);
}

/**
 * Redirection pour RETIRER sa réaction : pouvoir la poser, ou l'avoir posée. Un
 * lien rompu depuis n'enferme jamais une réaction chez l'autre ; `emoji` est
 * celui qu'on retire, et un autre que le sien n'ouvre rien.
 */
export async function resolveOwnReactionTarget(
  prisma: PostAclPrisma & Pick<PrismaClient, 'postReaction'>,
  postId: string,
  userId: string,
  emoji?: string,
): Promise<PostRedirectRecord | null> {
  const target = await resolveReactionTarget(prisma, postId, userId);
  if (target !== null) return target;
  const reacted = await resolveRedirectTarget(prisma, postId, userId, async () => true);
  return reacted !== null && (await hasOwnPostReaction(prisma, reacted.id, userId, emoji)) ? reacted : null;
}

/** L'accès qui ne doit rien à une conversation directe : l'audience déclarée, ou être nommé. */
const openWithoutConversation: PostVerdict = async (db, post, userId) =>
  Boolean(userId) && canUserViewPost(db, post, userId ?? '', { includeReferenced: true });

/** Une lecture qui échoue répond « rien à défaire » : le retrait se rejoue. */
async function hasOwnPostReaction(prisma: Pick<PrismaClient, 'postReaction'>, postId: string, userId: string, emoji?: string): Promise<boolean> {
  try {
    return (await prisma.postReaction.findFirst({ where: { postId, userId, ...(emoji ? { emoji: sanitizeEmoji(emoji) ?? emoji } : {}) }, select: { id: true } })) !== null;
  } catch {
    return false;
  }
}

/** L'auteur a-t-il encore à accepter la demande de message de cette personne ? Illisible : oui. */
async function awaitsMessageRequest(prisma: PostAclPrisma, authorId: string, userId: string): Promise<boolean> {
  try {
    const pending = await prisma.participant.findFirst({
      where: { userId: authorId, isActive: true, ...NOT_YET_ACCEPTED, conversation: { type: 'direct', participants: { some: { userId, isActive: true } } } },
      select: { id: true },
    });
    return pending !== null;
  } catch {
    return true;
  }
}

/**
 * Le droit d'être DANS la salle temps réel `post:<id>` : lire, et que
 * l'échéance ne soit pas passée. Après elle, l'audience ne dit plus rien
 * (#20576) : restent l'auteur et qui est nommé, tant que sa fenêtre est ouverte.
 *
 * Une story que son auteur a mise « à la une » se lit et se commente toujours :
 * sa salle reste ouverte à la même audience, tant que l'album la garde.
 */
export function resolveRoomTarget(
  prisma: PostAclPrisma,
  postId: string,
  userId: string,
  now: Date = new Date(),
): Promise<PostRedirectRecord | null> {
  return resolveRedirectTarget(prisma, postId, userId, roomVerdict(now));
}

function roomVerdict(now: Date): PostVerdict {
  return async (db, post, userId) => {
    if (!userId || !(await canUserConsumePost(db, post, userId))) return false;
    const expired = post.expiresAt != null && post.expiresAt.getTime() <= now.getTime();
    if (!expired || post.authorId === userId) return true;
    return (await isReferenceStillOpen(db, post, userId, now)) || isHighlightedByItsAuthor(db, post);
  };
}

/** Seul l'album de l'AUTEUR compte. Une lecture qui échoue ferme, comme pour une référence. */
async function isHighlightedByItsAuthor(prisma: PostAclPrisma, post: PostVisibilityRecord): Promise<boolean> {
  try {
    const album = await prisma.storyHighlight.findFirst({
      where: { ownerId: post.authorId, storyIds: { has: post.id } },
      select: { id: true },
    });
    return album !== null;
  } catch {
    return false;
  }
}
