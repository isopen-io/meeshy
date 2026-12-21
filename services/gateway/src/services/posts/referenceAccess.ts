/**
 * Le droit qu'une référence ouvre sur un contenu — la SEULE unité qui en
 * décide.
 *
 * Elle existe pour la raison qui a fait naître `messageMentions.ts` : quand une
 * règle vit dans les appelants, il suffit d'un nouvel appelant pour la perdre.
 * Les ouvertures détaillées sont nombreuses — `GET /posts/:postId`, ouverture
 * de story, de statut, de réel — et aucune ne doit la réimplémenter.
 *
 * La règle :
 *
 *   contenu vivant   → accès sans limite, comme un membre de l'audience
 *   contenu expiré   → une fenêtre de 24 h, ouverte par la première vue
 *   contenu supprimé → hors de portée d'ici (le filtre `deletedAt` a déjà
 *                      écarté le post avant qu'on arrive)
 *
 * Une FENÊTRE et non un instant : un droit qui s'éteint au premier affichage
 * punit ce que l'utilisateur ne contrôle pas — coupure réseau, changement
 * d'appareil, app tuée pendant la lecture. « Au moins une fois » serait
 * respecté à la lettre et trahi en pratique.
 *
 * Cette unité ne CONSOMME rien : elle lit. La consommation est un acte
 * explicite, posé par `POST /posts/:postId/view` (`consumeReferenceView`), et
 * jamais un effet de bord d'une lecture — la NSE préfetche le post à la
 * réception de la notification, et la revalidation cache-first relit derrière.
 */

import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { isBlockedWithAny } from '../../utils/blocking';

export type ReferenceAccessPrisma = Pick<PrismaClient, 'postMention' | 'user'>;

/** Ce qu'une décision d'accès a besoin de savoir du post. */
export type ReferenceAccessPost = {
  readonly id: string;
  readonly type: string;
  readonly expiresAt: Date | null;
  /**
   * REQUIS depuis #20720, et requis exprès : le verdict lit le blocage autour de
   * l'auteur, et un champ optionnel aurait laissé un appelant l'omettre en
   * silence — un `select` qui l'oublie ne compile plus. C'est le compilateur qui
   * tient la liste des sites, pas un commentaire.
   */
  readonly authorId: string;
};

/**
 * `none`     — pas de référence pour ce lecteur ; l'expiration s'applique normalement
 * `granted`  — droit intact, ou fenêtre encore ouverte : afficher malgré l'expiration
 * `consumed` — droit éteint : écran « ce contenu n'est plus disponible »
 */
export type ReferenceAccessVerdict = 'none' | 'granted' | 'consumed';

/** Durée pendant laquelle un contenu expiré reste ouvrable après la première vue. */
export const REFERENCE_VIEW_WINDOW_MS = 24 * 3600_000;

/**
 * Le cœur PUR de la décision — une fois qu'on sait qu'une référence existe.
 *
 * Extrait pour être appelé par TROIS lectures : `resolveReferenceAccess`
 * (unitaire, un `findUnique` — le verdict posé sur la charge utile),
 * `PostFeedService.getStories` (le tray, résolu en mémoire depuis un
 * `findMany` groupé — un `findUnique` par story y serait N+1), et
 * `isReferenceStillOpen` (`postVisibility.ts` — l'ACL, qui garde le fil de
 * commentaires, les réponses, la room `post:join` et les notifications).
 * Sans cette extraction, chacune aurait porté sa propre copie de la même
 * règle, et l'une aurait fini par diverger des autres — c'est exactement le
 * risque que cette unité existe pour fermer. C'est d'ailleurs ce qui s'est
 * produit côté ACL : elle testait l'EXISTENCE de la ligne, ignorait
 * `expiredViewAt`, et ouvrait donc tout ce qu'elle garde à un droit déjà
 * dépensé.
 *
 * Ne décide PAS `none` : l'absence de référence se constate différemment
 * selon la lecture (une ligne `null`, une clé absente d'une `Map`), donc
 * chaque appelant la tranche lui-même avant d'appeler cette fonction.
 */
export function verdictFor(
  expiresAt: Date | null,
  expiredViewAt: Date | null | undefined,
  now: Date,
): Exclude<ReferenceAccessVerdict, 'none'> {
  // Contenu vivant : la référence n'a rien à dépenser. Une fenêtre close par
  // une expiration PASSÉE ne doit pas fermer un contenu republié depuis.
  const expired = expiresAt !== null && expiresAt.getTime() <= now.getTime();
  if (!expired) return 'granted';

  if (!expiredViewAt) return 'granted';

  return now.getTime() - expiredViewAt.getTime() < REFERENCE_VIEW_WINDOW_MS ? 'granted' : 'consumed';
}

/**
 * **UNE RÉFÉRENCE N'OUVRE PAS LE CONTENU D'UN AUTEUR DONT UN BLOCAGE SÉPARE LE
 * LECTEUR** (#20720, décision explicite du point 3 de l'issue).
 *
 * Être nommé est un acte de l'auteur ; le blocage est un acte POSTÉRIEUR du même
 * auteur, qui révoque le premier. C'est la doctrine que #20205 et #20216
 * appliquent déjà au commentaire — « la liste le tait, un identifiant gardé
 * d'avant le blocage ne rouvre pas une action dessus » — et une référence gardée
 * d'avant le blocage est le même objet. Dans l'autre sens aussi : le lecteur qui
 * a bloqué l'auteur ne veut pas de son contenu.
 *
 * Elle se pose ICI parce que c'est le SITE UNIQUE du verdict de référence, que
 * les trois accès à voie de secours traversent (`PostService.getPostById`,
 * `recordView`, `readableEngagementTarget`). Écrite chez eux, elle divergerait.
 *
 * Elle se pose AVANT la lecture de la référence : il n'y a rien à apprendre d'un
 * droit qu'un blocage vient d'éteindre. Le lecteur n'est jamais séparé de
 * lui-même, et ce cas ne coûte aucune requête (`isBlockedWithAny`).
 */
export async function resolveReferenceAccess(params: {
  prisma: ReferenceAccessPrisma;
  post: ReferenceAccessPost;
  viewerId: string | undefined;
  now: Date;
  /**
   * `true` SEULEMENT quand l'appelant tient le post d'une lecture qui portait le
   * filtre d'audience (`buildViewerVisibilityFilter`) : ce filtre écarte déjà
   * tout auteur séparé du lecteur, dans les deux sens (#20720). Relire le
   * blocage y coûtait un aller-retour de plus, en série (#21499). L'absence fait
   * LIRE — la voie de secours, relue sans filtre, n'a pas cette preuve.
   */
  separationCleared?: boolean;
}): Promise<ReferenceAccessVerdict> {
  const { prisma, post, viewerId, now } = params;
  if (!viewerId) return 'none';
  if (!params.separationCleared && (await isBlockedWithAny(prisma, viewerId, [post.authorId]))) return 'none';

  try {
    const reference = await prisma.postMention.findUnique({
      where: { post_user_mention_unique: { postId: post.id, mentionedUserId: viewerId } },
      select: { expiredViewAt: true },
    });
    if (!reference) return 'none';

    return verdictFor(post.expiresAt, reference.expiredViewAt, now);
  } catch {
    // Une lecture en échec ne doit pas OUVRIR un contenu : `none` laisse la
    // règle d'audience ordinaire trancher, ce qui est la réponse sûre.
    return 'none';
  }
}

/**
 * Ouvre la fenêtre de consultation d'un contenu EXPIRÉ — l'acte explicite, posé
 * par `POST /posts/:postId/view` quand le contenu est réellement affiché.
 *
 * `updateMany` avec un filtre sur l'absence, jamais `update` : l'appel doit
 * être IDEMPOTENT. Un client rejoue sa vue à chaque reprise d'affichage, et
 * réécrire l'horodatage ferait glisser la fenêtre indéfiniment — le droit ne
 * s'éteindrait jamais, ce qui est exactement ce que la fenêtre existe pour
 * empêcher.
 *
 * Piège Prisma-Mongo : `{ expiredViewAt: null }` ne matche pas un document où
 * la clé est ABSENTE, c'est-à-dire toutes les références jamais consommées.
 * Les deux branches sont nécessaires.
 *
 * Best-effort — ne lève jamais : une vue perdue ne doit pas transformer un
 * affichage réussi en erreur.
 */
export async function consumeReferenceView(params: {
  prisma: ReferenceAccessPrisma;
  post: ReferenceAccessPost;
  viewerId: string;
  now: Date;
}): Promise<void> {
  const { prisma, post, viewerId, now } = params;

  const expired = post.expiresAt !== null && post.expiresAt.getTime() <= now.getTime();
  if (!expired) return;

  try {
    await prisma.postMention.updateMany({
      where: {
        postId: post.id,
        mentionedUserId: viewerId,
        OR: [{ expiredViewAt: { isSet: false } }, { expiredViewAt: null }],
      },
      data: { expiredViewAt: now },
    });
  } catch {
    // Silencieux à dessein : l'appelant a déjà rendu le contenu.
  }
}

/**
 * Pose le verdict sur la charge utile d'un contenu.
 *
 * Il voyage AVEC le contenu parce que le client ne peut pas le déduire : il ne
 * voit que `expiresAt`, et la référence lui est invisible. Sans ce champ, un
 * viewer refuserait d'afficher un contenu que le serveur autorise — il calcule
 * l'expiration en local (`StoryItem.isExpired`), et c'est tout ce qu'il sait.
 *
 * Le client garde `isExpired()` pour ce qu'il sait faire — masquer du tray,
 * griser un aperçu — mais l'OUVERTURE obéit à ce champ.
 */
export async function attachReferenceAccess<T extends ReferenceAccessPost>(params: {
  prisma: ReferenceAccessPrisma;
  post: T;
  viewerId: string | undefined;
  now: Date;
  separationCleared?: boolean;
}): Promise<T & { referenceAccess: ReferenceAccessVerdict }> {
  const referenceAccess = await resolveReferenceAccess(params);
  return { ...params.post, referenceAccess };
}
