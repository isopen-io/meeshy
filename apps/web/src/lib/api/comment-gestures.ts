import type { QueryClient } from '@tanstack/react-query';
import * as postsEndpoints from '@meeshy/shared/api/endpoints/posts';

import { editedLanguage } from '@/lib/send/compose-language';
import { COMMENT_HEART, withCommentReaction, withReactionOf, withServedReactions } from '@/lib/view/comment-reactions';

import { newClientMessageId } from './client-message-id';
import type { DataSource } from './config';
import type { ApiResult, HttpTransport } from './http';
import { outcomeOf } from './outcome';
import { commentRepliesQueryKey } from './comment-replies';
import { rereadCommentRows } from './comment-reply-previews';
import { writeCommentsDisabled } from './comment-settings';
import {
  COMMENT_MAX_LENGTH,
  commentsClosedBy,
  commentsQueryKey,
  shiftCommentCount,
  shiftReplyCount,
  type CommentInfiniteData,
  type PostComment,
} from './publication-comments';

/**
 * LES GESTES D'UNE RANGÉE DE COMMENTAIRE (#7135, première tranche de #7118) —
 * aimer, modifier, supprimer : plan → optimiste → appel → issue, la forme
 * EXACTE de `feed-gestures.ts` (`performPostGesture`), sur un autre objet.
 *
 * **POURQUOI UN MODULE NEUF.** `publication-comments.ts` tient déjà la
 * pagination, l'insertion optimiste et le compteur de la publication ; il est
 * à son budget. Et `comment-list.tsx` ne charge RIEN par contrat (son
 * doc-comment) : y poser du réseau ferait de la liste une surface non
 * éprouvable sans passerelle, ce qui est précisément ce qui la rend partageable
 * entre `/post/$post` et le lecteur de stories.
 *
 * ROUTES RÉELLES, lues avant d'être appelées :
 *
 *  - `POST|DELETE posts.byPostIdCommentsByCommentIdLike`
 *    (`services/gateway/src/routes/posts/comments.ts:679,774`, `requiredAuth`
 *    + `registeredUser`). Corps facultatif : `LikeSchema.emoji` a le DÉFAUT
 *    `'❤️'` (`routes/posts/types.ts:560`) et `UnlikeSchema` n'en a AUCUN
 *    (`:588`, « un défaut rendrait le repli inatteignable ») — donc rien
 *    n'est envoyé et le retrait vise la réaction la plus récente, ce que la
 *    règle produit appelle « la dernière posée ». La réponse rend
 *    `{ liked, likeCount, reactionSummary }` : le `likeCount` SERVI est
 *    absolu et remplace l'estimation. Hors audience d'INTERACTION ⇒ 404
 *    `COMMENT_NOT_FOUND`, jamais un 403 qui révélerait l'existence.
 *    **Cette route ne passe PAS par `withMutationLog`** : aucun
 *    `X-Client-Mutation-Id` n'est posé, poser l'en-tête annoncerait une
 *    idempotence que la passerelle n'offre pas ici.
 *  - `PATCH posts.byPostIdCommentsByCommentId` (`:524`) — corps
 *    `UpdateCommentSchema` (`types.ts:466`) : `content` ≤ 2000, `effectFlags`,
 *    `originalLanguage`, avec un `.refine` « Nothing to update ». Rend le
 *    commentaire SERVI (auteur + média + `postId`). 403 `FORBIDDEN` hors
 *    auteur, 403 `COMMENTS_DISABLED` sur un fil fermé (#16930), 400
 *    `EMPTY_CONTENT` sur un texte blanc. Idempotent par
 *    `X-Client-Mutation-Id` (`replayCost: 'converges'`).
 *  - `DELETE posts.byPostIdCommentsByCommentId` (`:853`) — rend
 *    `{ deleted: true }`, idempotent par `X-Client-Mutation-Id`. Ni le PATCH
 *    ni le DELETE ne gardent l'audience du POST, DÉLIBÉRÉMENT (le
 *    doc-comment de la route l'écrit : « le droit de retirer ce qu'on a
 *    publié ne peut pas dépendre de quelqu'un d'autre ») — le contrôle
 *    d'AUTEUR du service est leur seule garde, et c'est lui que la rangée
 *    reflète en n'offrant ces deux gestes que sur ses propres commentaires.
 *
 * LES ISSUES — et elles se lisent sur DEUX axes, pas un (revue-correction
 * #7135, défauts majeurs 1 et 4) :
 *
 *  - succès : l'optimiste reflète déjà la réalité ; une valeur servie le
 *    remplace ;
 *  - refus PERMANENT (`issue: 'refused'`) : l'optimiste est DÉFAIT **à
 *    l'identique** (le compteur retrouve sa valeur, la rangée sa PLACE),
 *    l'échec est annoncé AVEC SA RAISON, et **aucun rejeu n'est offert** —
 *    rejouer un 403 rendrait la même alerte indéfiniment (`outcome.ts:40-55`) ;
 *  - issue PASSAGÈRE (`issue: 'unconfirmed'`) : le rejeu À L'IDENTIQUE peut
 *    aboutir, donc c'est LÀ que « Réessayer » se pose. Ce que devient
 *    l'optimiste dépend alors de la NATURE du geste :
 *      · un geste RÉVERSIBLE (le cœur) le GARDE — le défaire ferait clignoter
 *        un cœur que le lecteur vient d'allumer, pour une panne qui se résout
 *        seule le plus souvent, et le rejeu porte sa direction (voir `on`) ;
 *      · un geste DESTRUCTEUR (modifier, supprimer) le DÉFAIT comme un refus.
 *        Laisser une rangée SUPPRIMÉE partie sur un 5xx faisait affirmer à
 *        l'écran une suppression que la passerelle venait de refuser : elle
 *        revenait au prochain chargement, et aucune file ne la rejouait
 *        (#5868 n'existe pas encore). C'était le défaut majeur 4.
 *
 * ET LA CAUSE NE SE DEVINE PAS : `comment.gesture.pending` nomme le RÉSEAU,
 * donc ne se sert que sur une absence de réponse ALORS QUE le lecteur est hors
 * ligne. Un 5xx / 429 a sa propre phrase — annoncer « hors ligne » sur une
 * panne de passerelle envoie l'utilisateur vérifier son wifi.
 *
 * UN GESTE À LA FOIS PAR RANGÉE ET PAR SENS — miroir `commentHeartInFlightIds`
 * (`PostDetailViewModel.swift:494`) : un second tap pendant l'appel enverrait
 * un `DELETE` qui croiserait le `POST` encore en route. Ce verrou-ci est la
 * garde de CORRECTION ; l'indisponibilité s'ANNONCE une couche plus haut
 * (`comment-thread.tsx`, `busyOf`), sans quoi le second tap est avalé en
 * silence par un bouton qui a l'air disponible (défaut majeur 7).
 */
export type CommentGestureDeps = {
  readonly source: DataSource;
  readonly transport: HttpTransport;
  readonly queryClient: QueryClient;
};

/**
 * Une CLÉ de catalogue, jamais un texte déjà traduit — seule la surface qui
 * annonce connaît la langue d'interface (même patron que `feed-gestures.ts`).
 * Une union LITTÉRALE, jamais `InterfaceCatalogKey` : `translate()` distribue
 * ses paramètres sur chaque clé du type qu'on lui passe.
 */
export type CommentGestureMessageKey =
  | 'comment.like.error'
  | 'comment.edit.error'
  | 'comment.delete.error'
  | 'comment.gesture.pending'
  | 'comment.gesture.unconfirmed'
  | 'comments.closed';

export const COMMENT_LIKE_FAILED_MESSAGE: CommentGestureMessageKey = 'comment.like.error';
export const COMMENT_EDIT_FAILED_MESSAGE: CommentGestureMessageKey = 'comment.edit.error';
/** LA MODIFICATION REFUSÉE PARCE QUE LE FIL S'EST FERMÉ (#16930) — `403 COMMENTS_DISABLED` : la rangée le DIT, pas un échec indistinct. */
export const COMMENT_EDIT_CLOSED_MESSAGE: CommentGestureMessageKey = 'comments.closed';
export const COMMENT_DELETE_FAILED_MESSAGE: CommentGestureMessageKey = 'comment.delete.error';
export const COMMENT_GESTURE_PENDING_MESSAGE: CommentGestureMessageKey = 'comment.gesture.pending';
export const COMMENT_GESTURE_UNCONFIRMED_MESSAGE: CommentGestureMessageKey = 'comment.gesture.unconfirmed';

/**
 * LA RAISON D'UN REFUS PERMANENT — ce qui REMPLACE « Réessayer » quand aucun
 * rejeu ne peut aboutir (défaut majeur 1). Même métier que
 * `send/failure-reason.ts`, dont ce module reprend la loi : on ne sert JAMAIS
 * `failure.error` tel quel (la prose de la passerelle, écrite pour un
 * développeur et pas toujours en français) — le STATUT, lui, est un contrat.
 */
export type CommentGestureReasonKey =
  | 'comment.refused.session'
  | 'comment.refused.right'
  | 'comment.like.limit';

/**
 * `refused` ⇒ aucun rejeu ne peut aboutir sans que l'utilisateur agisse
 * D'ABORD ailleurs ; `unconfirmed` ⇒ le rejeu À L'IDENTIQUE peut aboutir. Le
 * booléen qu'on aurait écrit à la place (« a échoué ») ne distinguait pas les
 * deux, et la rangée offrait le rejeu exactement là où il ne servait à rien.
 */
export type CommentGestureIssue = 'refused' | 'unconfirmed';

export type CommentGestureFailure = {
  readonly ok: false;
  readonly message: CommentGestureMessageKey;
  readonly issue: CommentGestureIssue;
  readonly reason?: CommentGestureReasonKey | undefined;
};

export type CommentGestureResult = { readonly ok: true } | CommentGestureFailure;

const inFlight = new Set<string>();

/** `false` est FIABLE, `true` ne l'est pas (`net/online.ts`) : on s'en sert
 * pour NOMMER une coupure certaine, jamais pour en supposer une. */
const readerIsOffline = (): boolean => typeof navigator !== 'undefined' && navigator.onLine === false;

/** L'ABSENCE de réponse est un fait de RÉSEAU ; un statut servi est un fait de
 * PASSERELLE. Les confondre fait dire « hors ligne » à une panne serveur. */
const unconfirmedMessage = (result: ApiResult<unknown> | null): CommentGestureMessageKey =>
  result === null && readerIsOffline() ? COMMENT_GESTURE_PENDING_MESSAGE : COMMENT_GESTURE_UNCONFIRMED_MESSAGE;

const notConfirmed = (result: ApiResult<unknown> | null): CommentGestureFailure => ({
  ok: false,
  message: unconfirmedMessage(result),
  issue: 'unconfirmed',
});

/* 403 et 404 disent la MÊME chose au lecteur : ce geste ne lui est pas ouvert.
   La passerelle rend 404 hors audience d'interaction plutôt qu'un 403, pour ne
   pas révéler l'existence du commentaire — la distinction la regarde, elle,
   pas le lecteur. */
const REFUSAL_REASONS: ReadonlyMap<number, CommentGestureReasonKey> = new Map<number, CommentGestureReasonKey>([
  [401, 'comment.refused.session'],
  [403, 'comment.refused.right'],
  [404, 'comment.refused.right'],
]);

const refused = (
  message: CommentGestureMessageKey,
  reason?: CommentGestureReasonKey | undefined,
): CommentGestureFailure => ({ ok: false, message, issue: 'refused', ...(reason === undefined ? {} : { reason }) });

const refusalOf = (status: number, message: CommentGestureMessageKey): CommentGestureFailure =>
  refused(message, REFUSAL_REASONS.get(status));

const newClientMutationId = (): string => newClientMessageId().replace(/^cid_/, 'cmid_');

const countOf = (value: number | null | undefined): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);

/**
 * L'ADRESSE EXACTE d'une rangée dans le corpus paginé — la page ET l'indice.
 * `publication-comments.ts` n'écrit QUE dans la page 0 (l'insertion optimiste
 * y est chez elle : la passerelle sert `createdAt desc`), mais un geste vise
 * une rangée DÉJÀ LUE, donc n'importe quelle page.
 */
type CommentSite = { readonly pageIndex: number; readonly index: number; readonly comment: PostComment };

function siteOf(data: CommentInfiniteData | undefined, commentId: string): CommentSite | undefined {
  if (data === undefined) return undefined;
  for (const [pageIndex, page] of data.pages.entries()) {
    const index = page.comments.findIndex((c) => c.id === commentId);
    const comment = page.comments[index];
    if (index >= 0 && comment !== undefined) return { pageIndex, index, comment };
  }
  return undefined;
}

/** Une SEULE page est recopiée — les autres gardent leur IDENTITÉ, donc aucune
 * rangée déjà peinte ne se re-rend (même discipline que `mapFirstPage`). */
function mapPage(
  data: CommentInfiniteData | undefined,
  pageIndex: number,
  update: (comments: readonly PostComment[]) => readonly PostComment[],
): CommentInfiniteData | undefined {
  if (data === undefined) return data;
  const page = data.pages[pageIndex];
  if (page === undefined) return data;
  const comments = update(page.comments);
  if (comments === page.comments) return data;
  return { ...data, pages: data.pages.map((p, i) => (i === pageIndex ? { ...p, comments } : p)) };
}

/** REMPLACE une rangée EN PLACE, jamais une seconde ligne à côté — miroir
 * `applyCommentUpdated` (`PostDetailViewModel+CommentEdit.swift:44-54`). */
export function replaceCommentAt(
  data: CommentInfiniteData | undefined,
  site: CommentSite,
  comment: PostComment,
): CommentInfiniteData | undefined {
  return mapPage(data, site.pageIndex, (comments) =>
    comments.map((c) => (c.id === site.comment.id ? comment : c)),
  );
}

export function removeCommentAt(data: CommentInfiniteData | undefined, site: CommentSite): CommentInfiniteData | undefined {
  return mapPage(data, site.pageIndex, (comments) => comments.filter((c) => c.id !== site.comment.id));
}

/**
 * RÉINSÈRE À SA PLACE — dans SA page, à SON indice. Une réinsertion « en
 * tête » passerait tous les témoins de rendu (la rangée est bien revenue) et
 * se verrait au premier usage : le commentaire d'il y a trois jours remonterait
 * au-dessus de celui de la minute. L'indice est BORNÉ par la longueur courante
 * : entre le retrait et le refus, un envoi optimiste a pu s'insérer en tête de
 * la page 0, et un indice hors bornes ferait un trou.
 */
export function insertCommentAt(data: CommentInfiniteData | undefined, site: CommentSite): CommentInfiniteData | undefined {
  return mapPage(data, site.pageIndex, (comments) => {
    if (comments.some((c) => c.id === site.comment.id)) return comments;
    const at = Math.min(site.index, comments.length);
    return [...comments.slice(0, at), site.comment, ...comments.slice(at)];
  });
}

type GestureParams = {
  readonly postId: string;
  readonly commentId: string;
  /** LA RACINE d'une RÉPONSE (#8583) — le geste vise alors la caisse des
   * réponses de cette racine (`comment-replies.ts`), pas le fil. */
  readonly parentId?: string | undefined;
  readonly deps: CommentGestureDeps;
};

/** LA CAISSE QUI PORTE LA RANGÉE — le fil, ou les réponses de sa racine. */
type CommentCache = { readonly postId: string; readonly parentId?: string | undefined };

const cacheKeyOf = (cache: CommentCache) =>
  cache.parentId === undefined || cache.parentId === ''
    ? commentsQueryKey(cache.postId)
    : commentRepliesQueryKey(cache.postId, cache.parentId);

const writeComments = (
  deps: CommentGestureDeps,
  cache: CommentCache,
  update: (data: CommentInfiniteData | undefined) => CommentInfiniteData | undefined,
): void => {
  deps.queryClient.setQueryData<CommentInfiniteData>(cacheKeyOf(cache), update);
};

const readSite = (deps: CommentGestureDeps, cache: CommentCache, commentId: string): CommentSite | undefined =>
  siteOf(deps.queryClient.getQueryData<CommentInfiniteData>(cacheKeyOf(cache)), commentId);

/** Le `likeCount` et le `reactionSummary` ABSOLUS servis par la passerelle — jamais un delta. */
const servedReactions = (data: unknown): { readonly likeCount: number; readonly reactionSummary?: Readonly<Record<string, number>> } | undefined => {
  const served = data as { readonly likeCount?: unknown; readonly reactionSummary?: unknown } | null;
  const count = served?.likeCount;
  if (typeof count !== 'number' || !Number.isFinite(count)) return undefined;
  const summary = served?.reactionSummary;
  return summary !== null && typeof summary === 'object' ? { likeCount: count, reactionSummary: summary as Readonly<Record<string, number>> } : { likeCount: count };
};

/** REMET la rangée LUE AU DÉPART à SA place courante — jamais à l'indice de
 * départ : entre l'écriture et le refus, un envoi optimiste a pu s'insérer. */
const restore = (deps: CommentGestureDeps, cache: CommentCache, commentId: string, comment: PostComment): void => {
  writeComments(deps, cache, (data) => {
    const current = siteOf(data, commentId);
    return current === undefined ? data : replaceCommentAt(data, current, comment);
  });
};

/**
 * LA RANGÉE QUE LE TAP VEUT VOIR — IDEMPOTENTE, jamais différentielle
 * (seconde revue-correction #7135, défaut majeur 1) : `withCommentReaction`
 * (`lib/view/comment-reactions.ts`) rend la rangée telle quelle quand la
 * direction voulue est DÉJÀ appliquée, si bien que trois rejeux d'un geste non
 * confirmé laissent le compte à +1, jamais +3. Par EMOJI depuis #24720 : le
 * cœur et 🤣 ont chacun leur compte, leur marque et leur verrou.
 */
/**
 * LA DIRECTION VOYAGE AVEC LA REQUÊTE, elle ne se relit pas dans le cache
 * (revue-correction #7135, défaut majeur 2). Ce module la déduisait de
 * `site.comment.isLikedByMe` AU MOMENT DE L'APPEL : inoffensif tant que le
 * rejeu ne survenait qu'après un rollback, faux dès que le rejeu porte sur un
 * optimiste RESTÉ POSÉ — ce que le défaut majeur 1 vient précisément
 * d'introduire pour le cœur, et ce que l'écho socket de #7118 et la file de
 * reprise #5868 introduiront encore. Le cache dirait alors « déjà aimé » et le
 * rejeu enverrait un `DELETE` là où le lecteur demandait un `POST`.
 *
 * `on` est ÉLU UNE FOIS, au tap, par la surface qui voit l'état du cœur.
 */
export async function performCommentLike(
  params: GestureParams & { readonly on: boolean; readonly emoji?: string | undefined },
): Promise<CommentGestureResult> {
  const { postId, commentId, on, deps } = params;
  const emoji = params.emoji ?? COMMENT_HEART;
  const flightKey = `like:${commentId}:${emoji}`;
  if (inFlight.has(flightKey)) return { ok: true };

  const site = readSite(deps, params, commentId);
  if (site === undefined) return refused(COMMENT_LIKE_FAILED_MESSAGE);

  const target = withCommentReaction(site.comment, emoji, on);
  writeComments(deps, params, (data) => {
    const current = siteOf(data, commentId);
    return current === undefined ? data : replaceCommentAt(data, current, withCommentReaction(current.comment, emoji, on));
  });

  inFlight.add(flightKey);
  try {
    const result = await sendCommentRequest(deps, {
      method: on ? 'POST' : 'DELETE',
      path: postsEndpoints.byPostIdCommentsByCommentIdLike(postId, commentId),
      idempotent: false,
      /* L'EMOJI VOYAGE DANS LES DEUX SENS : `UnlikeSchema` retire alors
         EXACTEMENT celui-là ; sans lui, la passerelle retirerait la réaction
         la plus récente — peut-être une autre que celle touchée. */
      body: { emoji },
      fixture: { liked: on, likeCount: countOf(target.likeCount), reactionSummary: target.reactionSummary ?? {} },
    }).catch(() => null);

    /* LE CŒUR EST RÉVERSIBLE : son optimiste RESTE sur une issue passagère, et
       c'est le rejeu — qui porte SA direction — qui tranchera. */
    if (result === null) return notConfirmed(result);

    if (result.ok) {
      const served = servedReactions(result.data);
      if (served !== undefined) {
        writeComments(deps, params, (data) => {
          const current = siteOf(data, commentId);
          return current === undefined ? data : replaceCommentAt(data, current, withServedReactions(current.comment, served, emoji));
        });
      }
      return { ok: true };
    }

    if (outcomeOf(result) !== 'permanent') return notConfirmed(result);

    /* LE RETOUR EXACT — l'emoji refusé reprend le compte et la marque LUS au
       départ, pas une soustraction : entre le tap et le refus, l'écho socket
       d'un autre lecteur a pu bouger le compte, et re-soustraire 1 ferait
       dériver le compteur. Les AUTRES emojis de la rangée ne bougent pas : un
       cœur posé pendant l'appel d'un 👍 refusé reste posé (#24720).
       `409` (plafond des cinq réactions par personne, `ConflictError`) est un
       refus permanent comme un autre ici — le lecteur a bien tapé, rien n'a
       pris : le taire serait le contrôle inerte de la loi 4. Le fil est
       INVALIDÉ en plus, le cache étant par construction périmé. Et c'est le
       SEUL refus dont la raison soit propre au cœur : le lecteur ne peut pas
       deviner qu'il vient d'atteindre un plafond, donc on le NOMME. */
    writeComments(deps, params, (data) => {
      const current = siteOf(data, commentId);
      return current === undefined ? data : replaceCommentAt(data, current, withReactionOf(current.comment, site.comment, emoji));
    });
    if (result.status === 409) {
      void rereadCommentRows(deps.queryClient, { rows: cacheKeyOf(params), page: commentsQueryKey(postId) });
      return refused(COMMENT_LIKE_FAILED_MESSAGE, 'comment.like.limit');
    }
    return refusalOf(result.status, COMMENT_LIKE_FAILED_MESSAGE);
  } finally {
    inFlight.delete(flightKey);
  }
}

export async function performCommentEdit(
  params: GestureParams & { readonly content: string; readonly originalLanguage?: string | undefined },
): Promise<CommentGestureResult> {
  const { postId, commentId, deps } = params;
  const content = params.content.trim();
  if (content === '' || content.length > COMMENT_MAX_LENGTH) return refused(COMMENT_EDIT_FAILED_MESSAGE);

  const flightKey = `edit:${commentId}`;
  if (inFlight.has(flightKey)) return { ok: true };

  const site = readSite(deps, params, commentId);
  if (site === undefined) return refused(COMMENT_EDIT_FAILED_MESSAGE);
  /* LA LANGUE SE LIT SUR LE COMMENTAIRE, PAS SUR L'APPELANT — c'est ICI que
     la loi s'applique, parce que c'est le seul site qui tient ENSEMBLE le
     texte corrigé et la langue qu'il portait déjà. La faire appliquer par
     l'hôte demanderait à chaque surface de la connaître, et la surface qui
     l'oublierait relabelliserait le commentaire en silence (#6600). */
  const declared = editedLanguage(site.comment.originalLanguage, params.originalLanguage);
  /* `UpdateCommentSchema` refuse un corps qui ne change RIEN (« Nothing to
     update ») — et un aller-retour qui ne change rien n'a de toute façon
     aucune raison de partir. */
  if (content === site.comment.content) return { ok: true };

  writeComments(deps, params, (data) => replaceCommentAt(data, site, { ...site.comment, content }));

  inFlight.add(flightKey);
  try {
    const result = await sendCommentRequest(deps, {
      method: 'PATCH',
      path: postsEndpoints.byPostIdCommentsByCommentId(postId, commentId),
      idempotent: true,
      body: { content, ...(declared === undefined ? {} : { originalLanguage: declared }) },
      fixture: { ...site.comment, content },
    }).catch(() => null);

    /* UNE MODIFICATION NON CONFIRMÉE SE DÉFAIT (défaut majeur 4) — garder le
       nouveau texte à l'écran ferait affirmer à la rangée une correction que
       la passerelle n'a jamais acceptée, et le texte d'avant reviendrait au
       prochain chargement sans qu'un mot l'ait annoncé. Le rejeu est offert :
       c'est LUI qui porte la reprise, pas un optimiste laissé en l'air. */
    if (result === null) {
      restore(deps, params, commentId, site.comment);
      return notConfirmed(result);
    }

    if (result.ok) {
      /* Une passerelle qui rend autre chose qu'un commentaire ne doit pas
         effacer ce qu'on vient d'écrire — même garde que `performComment`. */
      const served = result.data as PostComment | null;
      if (served !== null && typeof served === 'object' && typeof served.id === 'string') {
        writeComments(deps, params, (data) => {
          const current = siteOf(data, commentId);
          return current === undefined ? data : replaceCommentAt(data, current, served);
        });
      }
      return { ok: true };
    }

    restore(deps, params, commentId, site.comment);
    if (outcomeOf(result) !== 'permanent') return notConfirmed(result);
    /* LE FIL S'EST FERMÉ ENTRE-TEMPS (#16930) — la publication passe fermée
       dans chaque caisse, comme sur un envoi refusé : « Modifier » quitte le
       menu, et la rangée nomme la cause au lieu de « Réessayer ». */
    if (commentsClosedBy(result)) {
      writeCommentsDisabled(deps.queryClient, postId, true);
      return refused(COMMENT_EDIT_CLOSED_MESSAGE);
    }
    return refusalOf(result.status, COMMENT_EDIT_FAILED_MESSAGE);
  } finally {
    inFlight.delete(flightKey);
  }
}

export async function performCommentDelete(params: GestureParams & { readonly reason?: string }): Promise<CommentGestureResult> {
  const { postId, commentId, deps, reason } = params;
  const flightKey = `delete:${commentId}`;
  if (inFlight.has(flightKey)) return { ok: true };

  const site = readSite(deps, params, commentId);
  if (site === undefined) return refused(COMMENT_DELETE_FAILED_MESSAGE);

  writeComments(deps, params, (data) => removeCommentAt(data, site));
  shiftCommentCount(deps.queryClient, postId, -1);
  if (params.parentId !== undefined) shiftReplyCount(deps.queryClient, postId, params.parentId, -1);

  inFlight.add(flightKey);
  try {
    const result = await sendCommentRequest(deps, {
      method: 'DELETE',
      path: postsEndpoints.byPostIdCommentsByCommentId(postId, commentId),
      idempotent: true,
      ...(reason === undefined ? {} : { body: { reason } }),
      fixture: { deleted: true },
    }).catch(() => null);

    if (result !== null && result.ok) return { ok: true };

    /* UNE SUPPRESSION NON CONFIRMÉE SE DÉFAIT (défaut majeur 4) — la doctrine
       « l'optimiste tient » vaut pour un geste RÉVERSIBLE, pas pour celui-ci.
       Laisser la rangée partie sur un 5xx, décrémenter le compteur de la
       publication et n'annoncer qu'une ligne grise faisait CROIRE la
       suppression faite : elle revenait au prochain chargement, et aucune file
       ne rejouait le geste. L'écran affirmait un fait que la passerelle venait
       de refuser — la pire des trois formes du cycle 122. */
    writeComments(deps, params, (data) => insertCommentAt(data, site));
    shiftCommentCount(deps.queryClient, postId, 1);
    if (params.parentId !== undefined) shiftReplyCount(deps.queryClient, postId, params.parentId, 1);

    if (result === null || outcomeOf(result) !== 'permanent') return notConfirmed(result);
    return refusalOf(result.status, COMMENT_DELETE_FAILED_MESSAGE);
  } finally {
    inFlight.delete(flightKey);
  }
}

/**
 * UN GESTE, DÉCRIT — et c'est ce qui rend « Réessayer » possible sans que
 * l'hôte réécrive la branche : il garde la REQUÊTE qui a échoué et la rejoue
 * telle quelle. Sans cette forme, chaque surface aurait sa propre mémoire de
 * « quel geste a échoué sur quelle rangée », et deux d'entre elles auraient
 * fini par diverger.
 */
export type CommentGestureRequest = (
  | {
      readonly kind: 'like';
      readonly postId: string;
      readonly commentId: string;
      /** LA RÉACTION touchée (#24720) — absente, le cœur. */
      readonly emoji?: string | undefined;
      /** LA DIRECTION, ÉLUE AU TAP — jamais relue dans le cache au moment de
       * l'appel : un rejeu porté sur un optimiste NON défait y lirait l'état
       * DÉJÀ basculé et enverrait le verbe INVERSE (défaut majeur 2). */
      readonly on: boolean;
    }
  | {
      readonly kind: 'delete';
      readonly postId: string;
      readonly commentId: string;
      /** RETIRER (#11150) — le motif de la modération ; absent, l'auteur supprime le sien. */
      readonly reason?: string | undefined;
    }
  | {
      readonly kind: 'edit';
      readonly postId: string;
      readonly commentId: string;
      readonly content: string;
      readonly originalLanguage?: string | undefined;
    }
) & {
  /** La racine d'une RÉPONSE (#8583) — voyage avec la requête, donc avec son rejeu. */
  readonly parentId?: string | undefined;
};

export function performCommentGesture(
  request: CommentGestureRequest,
  deps: CommentGestureDeps,
): Promise<CommentGestureResult> {
  const parent = request.parentId === undefined ? {} : { parentId: request.parentId };
  if (request.kind === 'like')
    return performCommentLike({
      postId: request.postId,
      commentId: request.commentId,
      on: request.on,
      ...(request.emoji === undefined ? {} : { emoji: request.emoji }),
      ...parent,
      deps,
    });
  if (request.kind === 'delete')
    return performCommentDelete({
      postId: request.postId,
      commentId: request.commentId,
      ...parent,
      ...(request.reason === undefined ? {} : { reason: request.reason }),
      deps,
    });
  return performCommentEdit({
    postId: request.postId,
    commentId: request.commentId,
    ...parent,
    content: request.content,
    ...(request.originalLanguage === undefined ? {} : { originalLanguage: request.originalLanguage }),
    deps,
  });
}

/**
 * LE SEUL POINT DE SORTIE — une requête, son en-tête d'idempotence quand la
 * route la lit, et le bouchon `fixtures` à côté : deux chemins séparés
 * laisseraient l'un dériver de l'autre (la leçon des jumelles).
 */
function sendCommentRequest(
  deps: CommentGestureDeps,
  request: {
    readonly method: 'POST' | 'DELETE' | 'PATCH';
    readonly path: string;
    readonly idempotent: boolean;
    readonly body?: Readonly<Record<string, unknown>>;
    readonly fixture: unknown;
  },
): Promise<ApiResult<unknown>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return Promise.resolve({ ok: true, data: request.fixture });
  return deps.transport.request<unknown>({
    method: request.method,
    path: request.path,
    ...(request.body === undefined ? {} : { body: request.body }),
    ...(request.idempotent ? { headers: { 'X-Client-Mutation-Id': newClientMutationId() } } : {}),
  });
}
