import type { InfiniteData, QueryClient, QueryKey } from '@tanstack/react-query';

import type {
  CommentAddedEventData,
  CommentDeletedEventData,
  CommentLikedEventData,
  CommentReactionUpdateEventData,
  CommentUnlikedEventData,
  CommentUpdatedEventData,
  PostComment as SharedPostComment,
} from '@meeshy/shared/types/post';
import * as postsEndpoints from '@meeshy/shared/api/endpoints/posts';
import type { MessageSticker } from '@meeshy/shared/types/message-sticker';

import { unsentComments } from '@/lib/comments/unsent-comments';
import { shiftedCount, withCommentCount } from '@/lib/feed/interactions';
import type { PendingAttachment } from '@/lib/send/attachments';
import { withReactionAggregate, withReactionTotal } from '@/lib/view/comment-reactions';

import { updateCardPost, writeCardCache } from './card-caches';
import { appendReply, commentRepliesQueryKey, dropReply, onlyPreviewed, settleReply } from './comment-replies';
import { REPLIES_PER_ROOT, adoptServedReplies, splitServedReplies, type ServedReplies } from './comment-reply-previews';
import { writeCommentsDisabled } from './comment-settings';
import { unwrap } from './client';
import { newClientMessageId } from './client-message-id';
import type { DataSource } from './config';
import { requestComments, type FeedAuthor, type FeedMedia, type IdentityRefDeps } from './feed-pages';
import type { ApiFailure, ApiResult, Credential } from './http';
import type { OwnerCredential } from './owner-session';
import type { PostMediaUploadResult } from './post-media-upload';
import { dailyGestureLimitOf, type DailyGestureLimit } from './daily-gesture-limit';
import { rereadsItsHead } from './head-reread';
import { outcomeOf } from './outcome';
import { postQueryKey } from './publication-detail';
import { readsUnderItsRoom } from './publication-freshness';
import { STORY_FEED_QUERY_KEY, storyPostQueryKey, type StoryFeedPost } from './stories';
import { mergedTranslations, nonEmpty, translationDeliveryOf } from './translation-delivery';

/**
 * **LE PORT DES COMMENTAIRES D'UNE PUBLICATION** — le fil de commentaires que
 * la v3.1 n'avait pas, et dont DEUX surfaces dépendent : la liste de
 * `/post/$post` et le rail du lecteur de stories (une story EST une
 * publication éphémère, elle porte le même fil).
 *
 * Routes RÉELLES, lues avant d'être appelées :
 *
 *  - `GET posts.byPostIdComments?limit=&replies=2&cursor=` (aperçus : `comment-reply-previews.ts`)
 *    (`services/gateway/src/routes/posts/comments.ts:66`, `requiredAuth`).
 *    Sert les commentaires de PREMIER NIVEAU seuls (`parentId: null`,
 *    `PostCommentService.ts:402-447`), `createdAt desc, id desc`, curseur
 *    OPAQUE rendu dans `pagination.nextCursor`. Une requête MALFORMÉE est
 *    refusée en 400, jamais remplacée par des défauts (`:76-82`) — donc on
 *    transmet le curseur TEL QUEL, sans jamais le reconstruire.
 *    Hors audience ⇒ 404 `POST_NOT_FOUND`, indistinct de « n'existe pas »
 *    (D-6, et le commentaire de la route le dit : « distinguer révélerait
 *    l'existence du post »).
 *  - `POST posts.byPostIdComments`
 *    (`:179`, `requiredAuth` + `registeredUser` obligatoire ⇒ 401 anonyme).
 *    Corps `CreateCommentSchema` (`routes/posts/types.ts:428`) :
 *    `content` (≤ 2000, peut être vide SI un média ou un sticker est joint
 *    — ce port n'envoie de média que l'image d'un sticker, donc il exige du
 *    texte OU un sticker), `parentId?`, `effectFlags?`, `originalLanguage?`,
 *    `attachmentIds?`, `sticker?` (#9080).
 *    Refus propres à cette route : 403 `COMMENTS_DISABLED` (réglage auteur,
 *    `:214-216`), 404 `POST_NOT_FOUND` (hors audience d'INTERACTION — amis
 *    stricts, plus étroite que la lecture : « un contact DM non-ami peut lire
 *    le fil d'une story FRIENDS sans pouvoir y écrire », `:190-196`).
 *    Idempotent par `X-Client-Mutation-Id` (`withMutationLog`, `replayCost:
 *    'diverges'`) : sans cet en-tête, un rejeu INSÉRERAIT une seconde ligne.
 *
 * **Le Prisme ne descend PAS ici.** `PostComment.translations` porte la forme
 * `{ langue: { text, … } }` d'un POST, que `resolveFeedText`
 * (`lib/feed/text.ts` → `served()`, `lib/api/prism.ts`) dépouille déjà — le
 * rendu l'appelle, ce port ne réécrit aucune boucle (D-14, et la leçon des
 * trois familles divergentes du CLAUDE.md racine).
 */

export type PostComment = {
  readonly id: string;
  readonly content: string;
  readonly createdAt: string;
  readonly author: FeedAuthor;
  readonly parentId?: string | null;
  readonly originalLanguage?: string | null;
  /** `{ langue: { text, translationModel, confidenceScore?, createdAt } }` —
   * la forme d'un POST, jamais celle (tableau) d'un message. */
  readonly translations?: unknown;
  readonly likeCount?: number | null;
  /**
   * SERVI EXPLICITEMENT PAR LA PASSERELLE, `false` compris — dérivé des
   * `CommentReaction` du lecteur (`PostCommentService.ts:471-483`, qui dit
   * pourquoi : « c'est l'ABSENCE du champ qui faisait mentir le client »).
   * Un champ absent vaut donc « pas aimé », jamais « on ne sait pas ».
   */
  readonly isLikedByMe?: boolean;
  readonly replyCount?: number | null;
  readonly effectFlags?: number | null;
  readonly currentUserReactions?: readonly string[] | null;
  /** `{ emoji: compte }` servi par la passerelle (#24720) — lu par `commentReactionCount`, jamais en direct. */
  readonly reactionSummary?: Readonly<Record<string, number>> | null;
  readonly media?: readonly FeedMedia[] | null;
  /** La carte `{ url, token }` des adresses suivies (#9074) — `metadata.trackingLinks`
   * en REST, hissée en `trackingLinks` par le socket ; décodée par `trackingLinksOf`,
   * jamais lue telle quelle. Elle couvre le contenu ET la légende du média. */
  readonly metadata?: unknown;
  readonly trackingLinks?: unknown;
  /** Le sticker (#9080) — la forme `MessageSticker` d'un message, HISSÉE de
   * `metadata.sticker` par la passerelle (REST et socket) ; son image est le
   * premier `media`. Décodé par `commentStickerOf`, jamais lu tel quel. */
  readonly sticker?: unknown;
  /** Le lieu joint, HISSÉ de `metadata.location` par la passerelle ; décodé par `commentPlaceOf`. */
  readonly location?: unknown;
  /** L'ancre figée du média du post que ce commentaire cite (#6578) ; décodée par `commentQuoteOf`. */
  readonly quotedPostMedia?: unknown;
  /** Le média cité, relu à chaque service — absent quand il n'existe plus. */
  readonly quotedMedia?: FeedMedia | null;
  /**
   * **LOCAL SEULEMENT** — vrai tant que la passerelle n'a pas confirmé. Aucun
   * champ de ce nom ne voyage sur le fil : c'est la marque qui permet au rendu
   * de dire « pas encore parti » sans inventer un second cache à côté de
   * celui de la liste.
   */
  readonly pending?: boolean;
};

export type CommentPage = {
  readonly comments: readonly PostComment[];
  readonly pagination: { readonly limit: number; readonly hasMore: boolean; readonly nextCursor: string | null };
  /** LOCAL, première page d'un fil de réponses arrivé avec la page de commentaires (#26655) : `head`, l'aperçu seul ; `read`, le fil lu depuis. */
  readonly preview?: 'head' | 'read';
};

export type CommentPageParam = string | undefined;
export type CommentInfiniteData = InfiniteData<CommentPage, CommentPageParam>;

/** Le défaut de `FeedQuerySchema` côté serveur ; même valeur que le fil. */
export const COMMENTS_PAGE_SIZE = 20;

/** Sous la clé de la publication — invalider une publication emporte donc son
 * fil, et le fil ne relance jamais le Flux entier. */
export const commentsQueryKey = (postId: string) => [...postQueryKey(postId), 'comments'] as const;

export type CommentDeps = IdentityRefDeps & { readonly source: DataSource };

type RawCommentPagination = { readonly limit?: number; readonly hasMore?: boolean; readonly nextCursor?: string | null };

export async function loadCommentsPage(
  params: CommentDeps & { readonly postId: string; readonly cursor?: CommentPageParam; readonly signal?: AbortSignal },
): Promise<ApiResult<{ readonly page: CommentPage; readonly replies: readonly ServedReplies[] }>> {
  if (__FIXTURES__ && params.source === 'fixtures') {
    const { pageOfComments } = await import('./fixtures-comments');
    return { ok: true, data: { page: pageOfComments(params.postId, params.cursor), replies: [] } };
  }
  const query = new URLSearchParams({
    limit: String(COMMENTS_PAGE_SIZE),
    replies: String(REPLIES_PER_ROOT),
    ...(params.cursor !== undefined ? { cursor: params.cursor } : {}),
  });
  const result = await requestComments<PostComment>(params, {
    method: 'GET',
    path: `${postsEndpoints.byPostIdComments(params.postId)}?${query.toString()}`,
    ...(params.signal !== undefined ? { signal: params.signal } : {}),
  });
  if (!result.ok) return result;
  const raw = result.pagination as unknown as RawCommentPagination | undefined;
  const { comments, replies } = splitServedReplies(result.data);
  const pagination = { limit: COMMENTS_PAGE_SIZE, hasMore: raw?.hasMore ?? false, nextCursor: raw?.nextCursor ?? null };
  return { ok: true, data: { page: { comments, pagination }, replies } };
}

/** LA PAGE SUIVANTE EXIGE LES DEUX — `hasMore` ET un curseur. La passerelle
 * ne rend un curseur QUE lorsqu'il reste quelque chose (`:452-454`) ; lire le
 * seul curseur redemanderait sans fin la dernière page le jour où la forme
 * changerait. */
export function nextCommentCursor(page: CommentPage): CommentPageParam {
  const { hasMore, nextCursor } = page.pagination;
  return hasMore && typeof nextCursor === 'string' && nextCursor !== '' ? nextCursor : undefined;
}

/** Les pages aplaties, PREMIÈRE occurrence gardée : deux pages dont les
 * curseurs se chevauchent servent le même commentaire deux fois, et une clé
 * React dupliquée est une rangée qui disparaît. Même discipline que
 * `flattenFeedPages`. */
export function flattenCommentPages(data: CommentInfiniteData | undefined): readonly PostComment[] {
  if (data === undefined) return [];
  const seen = new Set<string>();
  const out: PostComment[] = [];
  for (const page of data.pages) {
    for (const c of page.comments) {
      if (seen.has(c.id)) continue;
      seen.add(c.id);
      out.push(c);
    }
  }
  return out;
}

const mapFirstPage = (
  data: CommentInfiniteData | undefined,
  update: (comments: readonly PostComment[]) => readonly PostComment[],
): CommentInfiniteData | undefined => {
  if (data === undefined) return data;
  const first = data.pages[0];
  if (first === undefined) return data;
  const comments = update(first.comments);
  if (comments === first.comments) return data;
  /* Seule la page 0 est recopiée — les suivantes gardent leur IDENTITÉ, donc
     aucune rangée déjà peinte ne se re-rend. */
  return { ...data, pages: [{ ...first, comments }, ...data.pages.slice(1)] };
};

/**
 * **TOUTES LES PAGES**, contrairement à `mapFirstPage` — nécessaire dès
 * qu'un événement en temps réel (édition, suppression, réaction) peut viser
 * une ligne posée par une page PLUS ANCIENNE que la première (#7227, W8) :
 * `mapFirstPage` sert exclusivement l'insertion d'une rangée NEUVE, toujours
 * la plus récente, donc toujours en tête. Chaque page dont rien ne change
 * garde son IDENTITÉ — aucune rangée déjà peinte ne se re-rend.
 */
const mapAllPages = (
  data: CommentInfiniteData | undefined,
  update: (comments: readonly PostComment[]) => readonly PostComment[],
): CommentInfiniteData | undefined => {
  if (data === undefined) return data;
  const pages = data.pages.map((page) => {
    const comments = update(page.comments);
    return comments === page.comments ? page : { ...page, comments };
  });
  return pages.every((page, i) => page === data.pages[i]) ? data : { ...data, pages };
};

/** EN TÊTE, parce que la passerelle sert `createdAt desc` : un commentaire
 * qu'on vient d'écrire est le plus récent. */
export function insertComment(data: CommentInfiniteData | undefined, comment: PostComment): CommentInfiniteData | undefined {
  return mapFirstPage(data, (comments) => [comment, ...comments]);
}

/** Le servi prend LA PLACE du provisoire — jamais une seconde ligne à côté. */
export function replaceComment(
  data: CommentInfiniteData | undefined,
  tempId: string,
  served: PostComment,
): CommentInfiniteData | undefined {
  return mapFirstPage(data, (comments) =>
    comments.some((c) => c.id === tempId) ? comments.map((c) => (c.id === tempId ? served : c)) : comments,
  );
}

export function dropComment(data: CommentInfiniteData | undefined, tempId: string): CommentInfiniteData | undefined {
  return mapFirstPage(data, (comments) => {
    const kept = comments.filter((c) => c.id !== tempId);
    return kept.length === comments.length ? comments : kept;
  });
}

/**
 * Le compteur de la PUBLICATION — le rail d'une story et la rangée d'une
 * carte le lisent sans jamais ouvrir la liste. Il bouge donc AVEC le
 * commentaire, et revient avec lui : sans cela, un refus laisserait un
 * compteur menteur derrière un fil vide.
 *
 * **DEUX FAMILLES DE CAISSES — et leur énumération a cédé à chaque écran
 * NOUVEAU.** Chacune a été trouvée en demandant, non pas « qui calcule ce
 * compte ? », mais **« qui l'AFFICHE ? »** :
 *
 *  - **les caisses qui peignent une CARTE de publication** — le Flux, les
 *    Réels, les enregistrées, la page d'un hashtag, les publications d'un
 *    profil, la fiche `/post/$post`. Elles ne sont plus nommées ici : le
 *    registre `card-caches.ts` les tient (#7341), et `updateCardPost` les
 *    parcourt. Cette énumération les RECOPIAIT, et la recopie a perdu tour à
 *    tour le Flux et les Réels (#7135), puis n'a jamais connu les
 *    enregistrées, le hashtag ni le profil (#7341) : on commentait depuis la
 *    fiche, on revenait à l'écran, et la carte affichait l'ancien compte ;
 *  - **les caisses du lecteur de STORIES**, d'une autre forme
 *    (`StoryFeedPost`, pas de pages) et qu'aucune carte de publication ne
 *    lit : `STORY_FEED_QUERY_KEY` — la pastille du rail (#7112) — et
 *    `storyPostQueryKey(postId)`, la TROISIÈME MARCHE du lecteur (#7120) : une
 *    story ouverte par LIEN, hors des 50 plus récentes, n'est QUE là, et
 *    `postQueryKey` vaut `['posts', id]` quand celle-ci vaut
 *    `['stories', 'post', id]`.
 *
 * **L'énumération porte DEUX affirmations, et c'est la seconde qui a cédé** :
 * « ces caisses appliquent la règle » se vérifie ; « ce sont les caisses où la
 * règle s'applique » ne se vérifie qu'en demandant, pour un ÉCRAN de plus,
 * d'où il lit son compte.
 *
 * **La règle elle-même vit dans `lib/feed/interactions.ts`** (`withCommentCount`,
 * `shiftedCount`) : la borne basse y est écrite une seule fois — la leçon que
 * `PostLikeMutation.swift` a coûtée à iOS. Un post absent d'une caisse y est
 * laissé tel quel.
 */
export function shiftCommentCount(queryClient: QueryClient, postId: string, delta: 1 | -1): void {
  const change = { postId, delta };
  updateCardPost(queryClient, postId, (post) => withCommentCount(post, change));
  queryClient.setQueryData<readonly StoryFeedPost[]>(STORY_FEED_QUERY_KEY, (stories) => {
    if (stories === undefined) return stories;
    if (!stories.some((s) => s.id === postId)) return stories;
    return stories.map((s) => (s.id === postId ? { ...s, commentCount: shiftedCount(s.commentCount, delta) } : s));
  });
  queryClient.setQueryData<StoryFeedPost>(storyPostQueryKey(postId), (story) =>
    story === undefined ? story : { ...story, commentCount: shiftedCount(story.commentCount, delta) },
  );
}

/** Une CLÉ de catalogue, jamais un texte déjà traduit — seule la surface qui
 * annonce connaît la langue d'interface (même patron que `feed-gestures.ts`). */
type CommentMessageKey =
  | 'comment.send.error'
  | 'comment.send.pending'
  | 'comment.send.empty'
  | 'comment.gesture.unconfirmed'
  | 'comments.closed'
  | 'post.daily_limit.comment.untimed';

export const COMMENT_FAILED_MESSAGE: CommentMessageKey = 'comment.send.error';
export const COMMENT_PENDING_MESSAGE: CommentMessageKey = 'comment.send.pending';
export const COMMENT_EMPTY_MESSAGE: CommentMessageKey = 'comment.send.empty';
/** LES COMMENTAIRES SONT FERMÉS (#16541) — `403 COMMENTS_DISABLED` : la publication passe fermée partout, et la surface le DIT au lieu d'un échec générique. */
export const COMMENT_CLOSED_MESSAGE: CommentMessageKey = 'comments.closed';
/** UNE PANNE DE PASSERELLE N'EST PAS UNE COUPURE RÉSEAU (revue-correction
 * #7135, défaut majeur 4) — `comment.send.pending` NOMME le réseau, donc ne
 * se sert que sur une absence de réponse alors que le lecteur est hors ligne.
 * Un 5xx annoncé « hors ligne » envoie l'utilisateur vérifier son wifi. */
export const COMMENT_UNCONFIRMED_MESSAGE: CommentMessageKey = 'comment.gesture.unconfirmed';
/** LA LIMITE DU JOUR (#9670) — la phrase SANS heure, que tout hôte sait dire ; celui qui lit `dailyLimit` dit l'heure (`commentResultText`). */
export const COMMENT_DAILY_LIMIT_MESSAGE: CommentMessageKey = 'post.daily_limit.comment.untimed';

const readerIsOffline = (): boolean => typeof navigator !== 'undefined' && navigator.onLine === false;

export type CommentResult =
  | { readonly ok: true; readonly notice?: CommentMessageKey }
  | { readonly ok: false; readonly message: CommentMessageKey; readonly dailyLimit?: DailyGestureLimit };

/**
 * LA BORNE D'UN CONTENU DE COMMENTAIRE, SITE UNIQUE — `2000`, parce que la
 * passerelle n'en a qu'une : `CreateCommentSchema.content.max(2000)` ET
 * `UpdateCommentSchema.content.max(2000)` (`routes/posts/types.ts:428,466`).
 * Refuser ICI, avant l'appel, plutôt que d'encaisser un 400 qui ne dirait rien
 * de précis au lecteur.
 *
 * **Elle a été déclarée DEUX fois** (#7135) — ici et dans `comment-gestures.ts`
 * —, chacune exportée, chacune consommée : le composeur et le champ d'édition
 * lisaient l'une, le port des gestes l'autre. Les deux valaient 2000, donc rien
 * ne se voyait. Le jour où l'une aurait bougé, « Enregistrer » serait resté
 * ACTIF sur un texte que le port refuse — un refus que le lecteur ne peut pas
 * comprendre. Le compilateur n'aurait rien dit : deux modules ont le droit
 * d'exporter le même nom.
 */
export const COMMENT_MAX_LENGTH = 2000;

/**
 * **LE CMID DÉRIVE DU `tempId`, IL NE S'EN INVENTE PAS UN SECOND** (#7151).
 *
 * La forme précédente appelait `newClientMessageId()` une SECONDE fois : le
 * cmid envoyé à la passerelle n'avait alors AUCUN lien avec l'id de la rangée
 * provisoire. L'écho `comment:added` revenait avec ce cmid, et le client ne
 * pouvait retrouver aucune rangée à réconcilier — la ligne s'insérait une
 * seconde fois, sous l'id serveur.
 *
 * `CommentAddedEventData.clientMutationId` était pourtant écrit POUR cet usage
 * (« insérée sous cet id local »). Ce qui manquait n'était pas le champ : c'est
 * que les deux identifiants ne se correspondaient pas. Un seul identifiant,
 * deux préfixes — et `optimisticIdOf` (`realtime-apply.ts`) refait le chemin
 * inverse.
 */
const mutationIdOf = (tempId: string): string => tempId.replace(/^cid_/, 'cmid_');

/**
 * **LE STICKER QU'UN COMMENTAIRE EMPORTE** (#9080) — la MÊME forme que celui
 * d'un message (`composer.tsx`, `sendSticker`) : le descripteur
 * `MessageSticker`, et l'image rendue DÉJÀ téléversée en `PostMedia`
 * (`uploadPostMedia`, contexte `comment`). Sans `picture`, seul le
 * descripteur part (un sticker emoji ou à gabarit) — la passerelle l'admet
 * comme pour un message.
 */
export type CommentStickerSend = {
  readonly sticker: MessageSticker;
  readonly picture?: PostMediaUploadResult;
};

/** LES MÉDIAS JOINTS (#9167) — l'image du sticker d'abord (`commentStickerOf`
 * la lit au premier rang), puis les photos et vidéos de la photothèque. */
const joinedMedia = (send: CommentStickerSend | undefined, media: readonly PostMediaUploadResult[] | undefined): readonly PostMediaUploadResult[] => [
  ...(send?.picture === undefined ? [] : [send.picture]),
  ...(media ?? []),
];

/** Ce que le sticker et les médias ajoutent au CORPS envoyé — `sticker` et `attachmentIds`. */
const stickerBodyOf = (send: CommentStickerSend | undefined, media?: readonly PostMediaUploadResult[]): Readonly<Record<string, unknown>> => {
  const joined = joinedMedia(send, media);
  return {
    ...(send === undefined ? {} : { sticker: send.sticker }),
    ...(joined.length === 0 ? {} : { attachmentIds: joined.map((piece) => piece.postMediaId) }),
  };
};

/** Ce que le sticker et les médias ajoutent à la rangée PROVISOIRE — la forme que la passerelle servira. */
const stickerRowOf = (send: CommentStickerSend | undefined, media?: readonly PostMediaUploadResult[]): Pick<PostComment, 'sticker' | 'media'> => {
  const joined = joinedMedia(send, media);
  return {
    ...(send === undefined ? {} : { sticker: send.sticker }),
    ...(joined.length === 0 ? {} : { media: joined.map((piece) => ({ id: piece.postMediaId, fileUrl: piece.fileUrl, mimeType: piece.mimeType })) }),
  };
};

/** Le palier de taille (#23153) : la clé `effectFlags` du corps et de la rangée provisoire, absente à 0. */
const effectFlagsOf = (effectFlags: number | undefined): Pick<PostComment, 'effectFlags'> =>
  effectFlags === undefined || effectFlags === 0 ? {} : { effectFlags };

/**
 * `owner` — LA SESSION DE L'AUTEUR, OBLIGATOIRE (#9743, `owner-session.ts`) :
 * lue dans le tour de la requête, qui porte SON jeton ; relue au retour, avant
 * toute écriture — le cache est celui du lecteur COURANT, et rien ne se range
 * sous la portée d'un auteur parti. Absente ou muette : rien ne part.
 */
export type CommentSendDeps = CommentDeps & { readonly queryClient: QueryClient; readonly owner: OwnerCredential };

const ownerOf = (deps: CommentSendDeps, authorId: string): Credential | null =>
  typeof deps.owner === 'function' ? deps.owner(`u_${authorId}`) : null;

/** 409 `MUTATION_IN_FLIGHT` — la première tentative est EN COURS sur la passerelle : attendre, jamais défaire. */
export const commentStillInFlight = (failure: ApiFailure): boolean => failure.status === 409 && failure.code === 'MUTATION_IN_FLIGHT';

/** LE REFUS « COMMENTAIRES FERMÉS » (#16541, #16930) — sa SIGNATURE, une seule fois : l'envoi et la modification la lisent ici. */
export const commentsClosedBy = (failure: ApiFailure): boolean => failure.status === 403 && failure.code === 'COMMENTS_DISABLED';

/**
 * **UN REFUS QU'AUCUN REJEU NE LÈVERA** — la règle de l'envoi ET du rejeu (`comment-replay.ts`), écrite une fois.
 * `outcomeOf` lit le statut : un `429` y est passager, à raison pour le limiteur global. La LIMITE DU JOUR (#9670)
 * partage ce statut et pas son sens — rejouer avant `resetAt` rend le même refus —, elle est donc définitive. Un
 * `409 MUTATION_IN_FLIGHT` ne l'est jamais : la première tentative se crée encore.
 */
export const commentFailureIsFinal = (failure: ApiFailure): boolean =>
  dailyGestureLimitOf(failure) !== null || (outcomeOf(failure) === 'permanent' && !commentStillInFlight(failure));

/** Un refus PERMANENT : le message à dire — et, fermés, la publication passe fermée dans chaque caisse. */
const refusalOf = (deps: CommentSendDeps, postId: string, failure: ApiFailure): CommentResult => {
  const dailyLimit = dailyGestureLimitOf(failure);
  if (dailyLimit !== null) return { ok: false, message: COMMENT_DAILY_LIMIT_MESSAGE, dailyLimit };
  if (!commentsClosedBy(failure)) return { ok: false, message: COMMENT_FAILED_MESSAGE };
  writeCommentsDisabled(deps.queryClient, postId, true);
  return { ok: false, message: COMMENT_CLOSED_MESSAGE };
};

const passing = (failure: ApiFailure): boolean => !commentFailureIsFinal(failure);

/** L'auteur n'est plus le lecteur connecté au retour : on rend l'issue sans rien écrire. */
const afterOwnerLeft = (result: ApiResult<PostComment> | null): CommentResult =>
  result !== null && result.ok ? { ok: true } : { ok: false, message: COMMENT_FAILED_MESSAGE };

/**
 * L'ENVOI — optimiste, puis l'issue, exactement la forme de
 * `performPostGesture` :
 *
 *  - texte vide ou trop long : AUCUN appel, aucun optimiste ;
 *  - succès : le servi remplace le provisoire, le compteur reste monté ;
 *  - panne PASSAGÈRE (réseau, 5xx, 408/425/429 — `outcomeOf`) : l'optimiste
 *    RESTE, marqué `pending`, l'appelant l'ANNONCE, et le commentaire ATTEND
 *    dans `unsentComments` avec son corps (ses `attachmentIds` compris) — son
 *    rejeu est `comment-replay.ts` (#9743) ;
 *  - refus PERMANENT (403 commentaires fermés, 404 hors audience, 401) : le
 *    texte ET le compteur sont défaits.
 */
export async function performComment(params: {
  readonly postId: string;
  readonly content: string;
  readonly author: FeedAuthor;
  readonly originalLanguage?: string | undefined;
  /** LA RACINE à laquelle cette réponse se rattache (#8583) — absent ⇒ un
   * commentaire de premier niveau. */
  readonly parentId?: string | undefined;
  /** Un sticker (#9080) — il suffit à rendre le commentaire non vide. */
  readonly sticker?: CommentStickerSend | undefined;
  /** Les photos et vidéos DÉJÀ téléversées (#9167) — elles suffisent aussi. */
  readonly media?: readonly PostMediaUploadResult[] | undefined;
  /** Les pièces d'ORIGINE de ces médias (#9743) — rendues au brouillon si un rejeu est refusé pour de bon. */
  readonly pieces?: readonly PendingAttachment[] | undefined;
  /** Le palier de taille choisi par le glissé sur Envoyer (#23153), sur les bits 20 à 22 ; 0 ou absent ⇒ aucune clé. */
  readonly effectFlags?: number | undefined;
  readonly deps: CommentSendDeps;
}): Promise<CommentResult> {
  const { postId, author, deps } = params;
  const content = params.content.trim();
  const bare = params.sticker === undefined && (params.media?.length ?? 0) === 0;
  if ((content === '' && bare) || content.length > COMMENT_MAX_LENGTH) {
    return { ok: false, message: COMMENT_EMPTY_MESSAGE };
  }
  const parentId = typeof params.parentId === 'string' && params.parentId !== '' ? params.parentId : undefined;
  if (parentId !== undefined) return performReply({ ...params, content, parentId });
  const credential = ownerOf(deps, author.id);
  if (credential === null) return { ok: false, message: COMMENT_FAILED_MESSAGE };

  const tempId = newClientMessageId();
  const optimistic: PostComment = {
    id: tempId,
    content,
    createdAt: new Date().toISOString(),
    author,
    pending: true,
    ...(params.originalLanguage === undefined ? {} : { originalLanguage: params.originalLanguage }),
    ...effectFlagsOf(params.effectFlags),
    ...stickerRowOf(params.sticker, params.media),
  };

  const key = commentsQueryKey(postId);
  deps.queryClient.setQueryData<CommentInfiniteData>(key, (data) => insertComment(data, optimistic));
  shiftCommentCount(deps.queryClient, postId, 1);

  const body = {
    content,
    ...(params.originalLanguage === undefined ? {} : { originalLanguage: params.originalLanguage }),
    ...effectFlagsOf(params.effectFlags),
    ...stickerBodyOf(params.sticker, params.media),
  };

  const result = await sendComment(deps, { postId, body, clientMutationId: mutationIdOf(tempId), credential }).catch(() => null);
  if (ownerOf(deps, author.id) === null) return afterOwnerLeft(result);
  const wait = () => parkUnsent({ tempId, authorId: author.id, postId, body, row: optimistic, pieces: params.pieces });

  if (result === null) {
    wait();
    return { ok: true, notice: readerIsOffline() ? COMMENT_PENDING_MESSAGE : COMMENT_UNCONFIRMED_MESSAGE };
  }

  if (result.ok) {
    const served = result.data;
    /* Une passerelle qui rend autre chose qu'un commentaire ne doit pas
       effacer le provisoire : on garde ce qu'on a écrit, et la liste se
       réconciliera à sa prochaine lecture. */
    if (served !== null && typeof served === 'object' && typeof (served as PostComment).id === 'string') {
      deps.queryClient.setQueryData<CommentInfiniteData>(key, (data) => replaceComment(data, tempId, served as PostComment));
    }
    return { ok: true };
  }

  /* Un STATUT servi est un fait de PASSERELLE, jamais de réseau. */
  if (passing(result)) {
    wait();
    return { ok: true, notice: COMMENT_UNCONFIRMED_MESSAGE };
  }

  deps.queryClient.setQueryData<CommentInfiniteData>(key, (data) => dropComment(data, tempId));
  shiftCommentCount(deps.queryClient, postId, -1);
  return refusalOf(deps, postId, result);
}

/**
 * **LE COMPTE DE RÉPONSES DE LA RACINE** (#8583) — il bouge AVEC la réponse
 * et revient avec elle, comme le compte de la publication : « Voir les
 * réponses (2) » au-dessus d'un fil qui en montre trois serait le compteur
 * menteur que `shiftCommentCount` existe pour empêcher. Une racine qu'aucune
 * page chargée ne porte est laissée telle quelle.
 */
export function shiftReplyCount(queryClient: QueryClient, postId: string, parentId: string, delta: number): void {
  const key = commentsQueryKey(postId);
  if (queryClient.getQueryData<CommentInfiniteData>(key) === undefined) return;
  queryClient.setQueryData<CommentInfiniteData>(key, (data) =>
    mapAllPages(data, (comments) =>
      comments.some((c) => c.id === parentId)
        ? comments.map((c) =>
            c.id === parentId ? { ...c, replyCount: Math.max(0, (typeof c.replyCount === 'number' ? c.replyCount : 0) + delta) } : c,
          )
        : comments,
    ),
  );
}

/**
 * **RÉPONDRE** (#8583) — la même forme que l'envoi d'un commentaire, dans la
 * caisse des réponses de la RACINE (`comment-replies.ts`), en QUEUE parce que
 * les réponses se lisent `createdAt ASC`. Trois compteurs bougent ensemble :
 * la caisse des réponses, le `replyCount` de la racine, et le compte de la
 * publication — la passerelle incrémente les deux derniers
 * (`PostCommentService.addComment`), une réponse EST un commentaire.
 *
 * Une caisse de réponses jamais lue est AMORCÉE de la seule réponse posée :
 * elle se voit tout de suite. Elle est déclarée périmée APRÈS la confirmation
 * seulement — avant, une relecture rendrait un fil qui ne la porte pas encore
 * et la ferait clignoter.
 */
async function performReply(params: {
  readonly postId: string;
  readonly content: string;
  readonly parentId: string;
  readonly author: FeedAuthor;
  readonly originalLanguage?: string | undefined;
  readonly sticker?: CommentStickerSend | undefined;
  readonly media?: readonly PostMediaUploadResult[] | undefined;
  readonly pieces?: readonly PendingAttachment[] | undefined;
  readonly effectFlags?: number | undefined;
  readonly deps: CommentSendDeps;
}): Promise<CommentResult> {
  const { postId, content, parentId, author, deps } = params;
  const credential = ownerOf(deps, author.id);
  if (credential === null) return { ok: false, message: COMMENT_FAILED_MESSAGE };
  const tempId = newClientMessageId();
  const optimistic: PostComment = {
    id: tempId,
    content,
    createdAt: new Date().toISOString(),
    author,
    parentId,
    pending: true,
    ...(params.originalLanguage === undefined ? {} : { originalLanguage: params.originalLanguage }),
    ...effectFlagsOf(params.effectFlags),
    ...stickerRowOf(params.sticker, params.media),
  };

  const key = commentRepliesQueryKey(postId, parentId);
  const held = deps.queryClient.getQueryData<CommentInfiniteData>(key);
  const seeded = held === undefined || onlyPreviewed(held);
  deps.queryClient.setQueryData<CommentInfiniteData>(key, (data) => appendReply(data, optimistic));
  shiftReplyCount(deps.queryClient, postId, parentId, 1);
  shiftCommentCount(deps.queryClient, postId, 1);

  const body = {
    content,
    parentId,
    ...(params.originalLanguage === undefined ? {} : { originalLanguage: params.originalLanguage }),
    ...effectFlagsOf(params.effectFlags),
    ...stickerBodyOf(params.sticker, params.media),
  };
  const result = await sendComment(deps, { postId, body, clientMutationId: mutationIdOf(tempId), credential }).catch(() => null);
  if (ownerOf(deps, author.id) === null) return afterOwnerLeft(result);
  const wait = () => parkUnsent({ tempId, authorId: author.id, postId, parentId, body, row: optimistic, pieces: params.pieces });

  if (result === null) {
    wait();
    return { ok: true, notice: readerIsOffline() ? COMMENT_PENDING_MESSAGE : COMMENT_UNCONFIRMED_MESSAGE };
  }

  if (result.ok) {
    const served = result.data;
    if (served !== null && typeof served === 'object' && typeof (served as PostComment).id === 'string') {
      deps.queryClient.setQueryData<CommentInfiniteData>(key, (data) => settleReply(data, tempId, served as PostComment));
    }
    if (seeded) void deps.queryClient.invalidateQueries({ queryKey: key, exact: true });
    return { ok: true };
  }

  if (passing(result)) {
    wait();
    return { ok: true, notice: COMMENT_UNCONFIRMED_MESSAGE };
  }

  deps.queryClient.setQueryData<CommentInfiniteData>(key, (data) => dropReply(data, tempId));
  shiftReplyCount(deps.queryClient, postId, parentId, -1);
  shiftCommentCount(deps.queryClient, postId, -1);
  return refusalOf(deps, postId, result);
}

/** LA CRÉATION N'A PAS ABOUTI (#9743) — le commentaire attend son rejeu, sous l'identifiant de CETTE tentative. */
function parkUnsent(waiting: {
  readonly tempId: string;
  readonly authorId: string;
  readonly postId: string;
  readonly parentId?: string;
  readonly body: Readonly<Record<string, unknown>>;
  readonly row: PostComment;
  readonly pieces: readonly PendingAttachment[] | undefined;
}): void {
  const { authorId, pieces, ...entry } = waiting;
  unsentComments.getState().park({ ...entry, scope: `u_${authorId}`, clientMutationId: mutationIdOf(entry.tempId), pieces: pieces ?? [], state: 'unsent' });
}

export function sendComment(
  deps: CommentDeps,
  params: {
    readonly postId: string;
    readonly body: Readonly<Record<string, unknown>>;
    /** DÉRIVÉ du `tempId` de la rangée provisoire — voir `mutationIdOf`. */
    readonly clientMutationId: string;
    /** Le jeton IMPOSÉ à cette requête — celui de l'auteur, lu avec son identité (#9743). */
    readonly credential?: Credential;
  },
): Promise<ApiResult<PostComment>> {
  if (__FIXTURES__ && deps.source === 'fixtures') {
    return import('./fixtures-comments').then(({ fixtureAddComment }) => fixtureAddComment(params.postId, params.body));
  }
  return deps.transport.request<PostComment>({
    method: 'POST',
    path: postsEndpoints.byPostIdComments(params.postId),
    body: params.body,
    headers: { 'X-Client-Mutation-Id': params.clientMutationId },
    ...(params.credential === undefined ? {} : { credential: params.credential }),
  });
}

/** FABRIQUE — `{ queryKey, queryFn, getNextPageParam }`, SANS `select`
 * (même motif que `feedInfiniteOptions`) : un appelant qui veut les pages
 * brutes (l'insertion optimiste) les a, celui qui veut la liste aplatie
 * compose `flattenCommentPages`. */
export function commentsInfiniteOptions(deps: CommentDeps & { readonly postId: string }, now?: () => number) {
  type Reading = { readonly pageParam?: CommentPageParam; readonly signal?: AbortSignal | undefined; readonly client?: QueryClient | undefined };
  const readPage = async ({ pageParam, signal, client }: Reading) => {
    const startedAt = Date.now();
    const { page, replies } = unwrap(
      await loadCommentsPage({
        ...deps,
        ...(pageParam != null ? { cursor: pageParam } : {}),
        ...(signal !== undefined ? { signal } : {}),
      }),
    );
    if (client !== undefined) adoptServedReplies(client, { postId: deps.postId, replies, startedAt });
    return page;
  };
  return {
    queryKey: commentsQueryKey(deps.postId),
    queryFn: readPage,
    persister: readsUnderItsRoom(
      deps.postId,
      rereadsItsHead<CommentPage, PostComment>({
        readHead: (signal, client) => readPage({ signal, client }),
        rowsOf: ({ comments }) => comments,
        withRows: (page, comments) => ({ ...page, comments }),
        now,
      }),
    ),
    initialPageParam: undefined as CommentPageParam,
    getNextPageParam: nextCommentCursor,
  };
}


/**
 * **LA GARDE DE FORME VIT AVEC CE QU'ELLE GARDE** (#7151) — `comment:added`, l'événement que la
 * passerelle émet depuis toujours (`event-names.ts:423`) et que personne
 * n'écoutait : mesuré avant ce lot, `grep -rn "comment:added"` sur `src/`
 * rendait VIDE. Il fallait recharger pour voir le commentaire d'un tiers.
 */
export function isCommentAdded(payload: unknown): payload is CommentAddedEventData {
  if (typeof payload !== 'object' || payload === null) return false;
  const p = payload as Record<string, unknown>;
  if (typeof p.postId !== 'string' || typeof p.commentCount !== 'number') return false;
  if (p.clientMutationId !== undefined && typeof p.clientMutationId !== 'string') return false;
  const comment = p.comment;
  if (typeof comment !== 'object' || comment === null) return false;
  const c = comment as Record<string, unknown>;
  return typeof c.id === 'string' && typeof c.content === 'string' && typeof c.createdAt === 'string';
}

/* ------------------------------------------------------------------ #7151 --
 * **L'APPLICATION DE `comment:added` VIT ICI, PAS DANS `realtime-apply.ts`.**
 *
 * D-98 l'exige : « un écouteur temps réel n'IMPORTE pas le cache qu'il met à
 * jour — le chunk `realtime` ne doit tirer aucun cache de route ». Mesuré : y
 * importer ce module faisait passer `realtime` de 4,8 à **5,05 Ko**, au-dessus
 * de son plafond de 5. Ce n'était pas `shiftCommentCount` (0,01 Ko) mais le
 * module ENTIER — transport, fixtures, messages de catalogue.
 *
 * La garde de FORME (`isCommentAdded`) reste dans le site unique : elle est
 * pure et n'importe rien. Seule l'APPLICATION descend ici, et `socket.ts` la
 * rejoint par un `import()` — le motif que ce fichier emploie déjà pour
 * `fixtures-comments`.
 * -------------------------------------------------------------------------- */
/**
 * LA RANGÉE PROVISOIRE QUE CET ÉCHO RÉCONCILIE.
 *
 * `CommentAddedEventData.clientMutationId` existe pour ça — son doc-comment le
 * dit : « ré-émis dans l'écho pour que l'ÉMETTEUR réconcilie sa ligne optimiste
 * (insérée sous cet id local) ». Encore faut-il que les deux identifiants se
 * correspondent : le cmid DÉRIVE désormais du `tempId` de la rangée
 * (`publication-comments.ts`), un seul identifiant sous deux préfixes.
 */
/**
 * **LA CHARGE SOCKET SE PROJETTE DANS LA FORME QUE LE CACHE TIENT** (D-26,
 * « cache = forme du fil ») — le même geste que `rawMessageFromSocket` vingt
 * lignes plus haut, pour la même raison.
 *
 * `PostComment` du fil déclare `createdAt: string | Date` ; le cache de
 * web-v2 ne tient que des CHAÎNES, et `decodeCommentsPage` est seul à les
 * revivre. La garde a déjà vérifié le type à l'exécution ; cette projection le
 * dit au typage, sans second décodage.
 */
const commentFromSocket = (comment: SharedPostComment): PostComment =>
  ({
    ...comment,
    createdAt: typeof comment.createdAt === 'string' ? comment.createdAt : comment.createdAt.toISOString(),
  }) as PostComment;

const optimisticIdOf = (clientMutationId: string | undefined): string | undefined =>
  clientMutationId === undefined || !clientMutationId.startsWith('cmid_')
    ? undefined
    : `cid_${clientMutationId.slice('cmid_'.length)}`;

/**
 * **TROIS CHEMINS, ET UN SEUL BOUGE LE COMPTEUR.**
 *
 * 1. l'id est DÉJÀ dans la liste ⇒ aucune rangée. `insertComment` pose en tête
 *    SANS regarder l'id, la garde est donc ici.
 * 2. l'écho porte le cmid d'une rangée PROVISOIRE locale ⇒ elle prend sa place.
 * 3. sinon ⇒ insertion.
 *
 * Le compteur, lui, prend le `commentCount` SERVI dans les trois cas (#7404),
 * liste ouverte ou non : un delta local gardait à vie tout écart de départ.
 */
export function applyCommentAdded(queryClient: QueryClient, payload: unknown): void {
  /* LA GARDE EST ICI, plus chez l'appelant : `socket.ts` route, il ne juge
     pas. Une charge inattendue sort SANS lever — un événement d'une version
     voisine ne casse pas l'écran. */
  if (!isCommentAdded(payload)) return;
  const data = payload;
  const parentId = typeof data.comment.parentId === 'string' && data.comment.parentId !== '' ? data.comment.parentId : undefined;
  if (parentId !== undefined) {
    applyReplyAdded(queryClient, data.postId, parentId, commentFromSocket(data.comment), data.clientMutationId);
  } else {
    applyRootAdded(queryClient, data.postId, commentFromSocket(data.comment), data.clientMutationId);
  }
  setCommentCountServed(queryClient, data.postId, data.commentCount);
}

function applyRootAdded(queryClient: QueryClient, postId: string, servi: PostComment, clientMutationId: string | undefined): void {
  const key = commentsQueryKey(postId);
  const cached = queryClient.getQueryData<CommentInfiniteData>(key);
  if (cached === undefined) return;
  const present = flattenCommentPages(cached);
  if (present.some((c) => c.id === servi.id)) return;
  const tempId = optimisticIdOf(clientMutationId);
  const settles = tempId !== undefined && present.some((c) => c.id === tempId);
  queryClient.setQueryData<CommentInfiniteData>(key, (d) => (settles ? replaceComment(d, tempId, servi) : insertComment(d, servi)));
}

/**
 * **UNE RÉPONSE REJOINT SA RACINE, JAMAIS LE PREMIER NIVEAU** (#8583) — avant
 * ce lot, l'écho d'une réponse s'insérait EN TÊTE du fil, à plat, comme un
 * commentaire neuf. Les trois chemins d'`applyCommentAdded`, dans la caisse
 * des réponses (en QUEUE, ordre ASC) ; et, pour une réponse NEUVE, le compte
 * de la racine. Rien n'est fabriqué si ni le fil
 * ni les réponses ne sont ouverts — même règle que le premier niveau.
 */
function applyReplyAdded(
  queryClient: QueryClient,
  postId: string,
  parentId: string,
  servi: PostComment,
  clientMutationId: string | undefined,
): void {
  const key = commentRepliesQueryKey(postId, parentId);
  const held = queryClient.getQueryData<CommentInfiniteData>(key);
  if (held === undefined && queryClient.getQueryData<CommentInfiniteData>(commentsQueryKey(postId)) === undefined) return;
  const present = flattenCommentPages(held);
  if (present.some((c) => c.id === servi.id)) return;
  const tempId = optimisticIdOf(clientMutationId);
  if (tempId !== undefined && present.some((c) => c.id === tempId)) {
    queryClient.setQueryData<CommentInfiniteData>(key, (d) => settleReply(d, tempId, servi));
    return;
  }
  if (held !== undefined) queryClient.setQueryData<CommentInfiniteData>(key, (d) => appendReply(d, servi));
  shiftReplyCount(queryClient, postId, parentId, 1);
}

/**
 * **TOUTES LES CAISSES D'UNE PUBLICATION, PAR UN PRÉFIXE** (#8583) — le fil
 * ET chaque caisse de réponses (`comment-replies.ts`, même forme, clé
 * préfixée par `commentsQueryKey`). Une édition, un cœur, une traduction ou
 * une suppression qui vise une RÉPONSE la trouve donc sans second inventaire.
 */
const commentCacheKeys = (queryClient: QueryClient, postId: string): readonly QueryKey[] =>
  queryClient
    .getQueriesData<CommentInfiniteData>({ queryKey: commentsQueryKey(postId) })
    .filter(([, data]) => data !== undefined)
    .map(([key]) => key);

/** La racine d'une caisse de réponses, lue sur sa clé — `undefined` pour le fil. */
const parentOfCacheKey = (key: QueryKey): string | undefined => {
  const parent = key[4];
  return key[3] === 'replies' && typeof parent === 'string' ? parent : undefined;
};

/* ------------------------------------------------------------------ #7227 --
 * **W8 — `comment:updated` / `comment:deleted` / `comment:liked` /
 * `comment:unliked` : LE FIL DE COMMENTAIRES SUIT LA PASSERELLE EN DIRECT.**
 *
 * Les quatre événements existent depuis toujours côté passerelle
 * (`SocialEventsHandler.ts:554,565,569,590,591`) ; `socket.ts` n'en écoutait
 * AUCUN — mesuré avant ce lot, comme pour `comment:added` (#7151).
 * -------------------------------------------------------------------------- */

/** LA GARDE DE `comment:updated` — même discipline que `isCommentAdded`. */
export function isCommentUpdated(payload: unknown): payload is CommentUpdatedEventData {
  if (typeof payload !== 'object' || payload === null) return false;
  const p = payload as Record<string, unknown>;
  if (typeof p.postId !== 'string') return false;
  const comment = p.comment;
  if (typeof comment !== 'object' || comment === null) return false;
  const c = comment as Record<string, unknown>;
  return typeof c.id === 'string' && typeof c.content === 'string' && typeof c.createdAt === 'string';
}

/**
 * **CE QUI APPARTIENT AU LECTEUR NE VIENT PAS DU SERVEUR** — jumelle EXACTE
 * de `feed-realtime.ts#merged` pour les PUBLICATIONS, et pour la même raison :
 * `comment:updated` est diffusé à TOUT le fil, donc sa charge ne peut pas
 * porter juste pour chacun ce qui se lit PAR LECTEUR. C'est mesuré, pas
 * supposé — `PostCommentService.getCommentAsUpdateResult`
 * (`services/gateway/src/services/PostCommentService.ts:375-399`, la relecture
 * que la route PATCH diffuse) sélectionne `likeCount` mais NI `isLikedByMe`
 * NI `currentUserReactions`.
 *
 * Sans cette préservation, un auteur corrigeant une faute de frappe vidait le
 * cœur de tous ceux qui avaient aimé son commentaire.
 *
 * Spread CONDITIONNEL, jamais `a ?? b` : sous `exactOptionalPropertyTypes`,
 * poser explicitement `undefined` sur une propriété optionnelle est un défaut
 * de type. La comparaison est `== null` pour couvrir les deux formes
 * d'absence ; un `false` TENU est une réponse du lecteur (« je n'aime pas »),
 * pas une absence, et il survit. Les COMPTEURS, eux, ne sont pas préservés —
 * `likeCount` est un agrégat que le serveur tient mieux que nous.
 */
const mergedComment = (incoming: PostComment, held: PostComment): PostComment => ({
  ...incoming,
  ...(held.isLikedByMe == null ? {} : { isLikedByMe: held.isLikedByMe }),
  ...(held.currentUserReactions == null ? {} : { currentUserReactions: held.currentUserReactions }),
});

/** L'ÉDITION REMPLACE LA LIGNE EN PLACE, sur TOUTES les pages — une
 * publication éditée ne trie rien, `mapAllPages` suffit là où `mapFirstPage`
 * ne visait que l'insertion. Une page qui ne PORTE pas la ligne éditée garde
 * son IDENTITÉ (la liste ne se re-rend pas en entier) ; une liste jamais
 * ouverte n'est pas fabriquée. */
export function applyCommentUpdated(queryClient: QueryClient, payload: unknown): void {
  if (!isCommentUpdated(payload)) return;
  const updated = commentFromSocket(payload.comment);
  commentCacheKeys(queryClient, payload.postId).forEach((key) =>
    queryClient.setQueryData<CommentInfiniteData>(key, (d) =>
      mapAllPages(d, (comments) =>
        comments.some((c) => c.id === updated.id)
          ? comments.map((c) => (c.id === updated.id ? mergedComment(updated, c) : c))
          : comments,
      ),
    ),
  );
}

/** LA GARDE DE `comment:deleted` — `commentCount` est l'agrégat ABSOLU de la
 * publication après retrait, jamais un delta (miroir de `comment:added`). */
export function isCommentDeleted(payload: unknown): payload is CommentDeletedEventData {
  if (typeof payload !== 'object' || payload === null) return false;
  const p = payload as Record<string, unknown>;
  if (typeof p.postId !== 'string' || typeof p.commentId !== 'string' || typeof p.commentCount !== 'number') return false;
  /* CE QU'ELLE DÉPLIE, ELLE LE VÉRIFIE (revue-correction W8) : `applyCommentDeleted`
     fait `[...deletedCommentIds ?? []]`, et un champ qui n'est pas itérable y
     levait un `TypeError` — dans un `import().then()`, un rejet non intercepté,
     alors que ce module promet qu'une charge invalide « ne change rien et ne
     lève pas ». Le champ est OPTIONNEL (additif, cf. son doc-comment partagé) :
     absent ⇒ conforme ; présent ⇒ tableau de chaînes, ou rien. */
  if (p.deletedCommentIds === undefined) return true;
  return Array.isArray(p.deletedCommentIds) && p.deletedCommentIds.every((id) => typeof id === 'string');
}

/**
 * **LE JUMEAU ABSOLU DE `shiftCommentCount`** — celui-ci REÇOIT le compte
 * plutôt que de le calculer par delta : un `comment:deleted` porte déjà le
 * total serveur, et un client qui redériverait un delta depuis une liste
 * PARTIELLE (page non chargée) diverge.
 *
 * **LES MÊMES CAISSES que son jumeau DELTA**, sans exception — les caisses
 * de CARTES par le registre (`updateCardPost`), puis les deux du lecteur de
 * stories. `storyPostQueryKey` est justement celle qu'aucune autre n'atteint :
 * une story ouverte par LIEN, hors des 50 plus récentes, n'est QUE là. Sans
 * elle (revue-correction W8, #7227), quelqu'un supprimait son commentaire sous
 * la story qu'on regarde par lien, la ligne quittait le fil, **et la pastille
 * du rail restait au chiffre d'avant** — le défaut que #7120 avait payé sur la
 * voie ADDITIVE, rejoué sur la voie SERVIE.
 *
 * Un envoi du lecteur encore en attente n'est pas dans le compte servi : il s'y
 * ajoute, sinon son échec retirerait un commentaire que personne n'a compté.
 */
export function setCommentCountServed(queryClient: QueryClient, postId: string, served: number): void {
  const waiting = commentCacheKeys(queryClient, postId).flatMap((key) => flattenCommentPages(queryClient.getQueryData<CommentInfiniteData>(key)).filter((c) => c.pending === true));
  const count = served + waiting.length;
  updateCardPost(queryClient, postId, (post) => (post.commentCount === count ? post : { ...post, commentCount: count }));
  queryClient.setQueryData<readonly StoryFeedPost[]>(STORY_FEED_QUERY_KEY, (stories) => {
    if (stories === undefined) return stories;
    if (!stories.some((s) => s.id === postId)) return stories;
    return stories.map((s) => (s.id === postId ? { ...s, commentCount: count } : s));
  });
  queryClient.setQueryData<StoryFeedPost>(storyPostQueryKey(postId), (story) =>
    story === undefined || story.commentCount === count ? story : { ...story, commentCount: count },
  );
}

/**
 * LA CIBLE ET SES DESCENDANTS NOMMÉS QUITTENT LE FIL, sur TOUTES les pages ;
 * le compte SERVI se pose à chaque caisse qui l'affiche INCONDITIONNELLEMENT
 * (`setCommentCountServed`) — même si la liste de commentaires n'est pas
 * ouverte, la carte de chaque écran et la pastille du rail doivent rester
 * justes. `deletedCommentIds` porte le
 * sous-arbre entier (soft-delete côté serveur) : chaque caisse de la
 * publication — le fil et les réponses de chaque racine (#8583) — en retire
 * ce qu'elle porte, et une caisse de réponses rend le compte de SA racine.
 */
export function applyCommentDeleted(queryClient: QueryClient, payload: unknown): void {
  if (!isCommentDeleted(payload)) return;
  const ids = new Set<string>([payload.commentId, ...(payload.deletedCommentIds ?? [])]);
  const { postId } = payload;
  commentCacheKeys(queryClient, postId).forEach((key) => {
    const removed = flattenCommentPages(queryClient.getQueryData<CommentInfiniteData>(key)).filter((c) => ids.has(c.id)).length;
    if (removed === 0) return;
    queryClient.setQueryData<CommentInfiniteData>(key, (d) => mapAllPages(d, (comments) => comments.filter((c) => !ids.has(c.id))));
    const parent = parentOfCacheKey(key);
    if (parent !== undefined) shiftReplyCount(queryClient, postId, parent, -removed);
  });
  setCommentCountServed(queryClient, postId, payload.commentCount);
}

/** LA GARDE PARTAGÉE de `comment:liked` / `comment:unliked` — même forme
 * (`CommentLikedEventData`/`CommentUnlikedEventData`), même garantie de
 * `likeCount` ABSOLU (doc-comment du couple dans `@meeshy/shared/types/post`). */
export function isCommentLikeEvent(payload: unknown): payload is CommentLikedEventData | CommentUnlikedEventData {
  if (typeof payload !== 'object' || payload === null) return false;
  const p = payload as Record<string, unknown>;
  return (
    typeof p.postId === 'string' &&
    typeof p.commentId === 'string' &&
    typeof p.userId === 'string' &&
    typeof p.emoji === 'string' &&
    typeof p.likeCount === 'number'
  );
}

/**
 * `likeCount` ABSOLU remplace l'estimation, sur TOUTES les pages. `liked`
 * (posé par l'appelant — `true` pour `comment:liked`, `false` pour
 * `comment:unliked`) ne pose `isLikedByMe` QUE pour le geste du LECTEUR (un
 * autre de SES appareils) : le cœur d'un AUTRE ne remplit jamais le mien —
 * même garde que `post:liked` (`socket.ts#onPostLikeChanged`).
 */
export function applyCommentLikeEvent(queryClient: QueryClient, payload: unknown, viewerId: string, liked: boolean): void {
  if (!isCommentLikeEvent(payload)) return;
  const { commentId, emoji, likeCount } = payload;
  const mine = payload.userId === viewerId ? { mine: liked } : {};
  rewriteComment(queryClient, payload.postId, commentId, (c) => withReactionTotal(c, { emoji, likeCount, ...mine }));
}

/** Réécrit UNE rangée dans chaque caisse de la publication — le fil et les réponses de chaque racine. */
function rewriteComment(queryClient: QueryClient, postId: string, commentId: string, update: (comment: PostComment) => PostComment): void {
  commentCacheKeys(queryClient, postId).forEach((key) =>
    queryClient.setQueryData<CommentInfiniteData>(key, (d) =>
      mapAllPages(d, (comments) => (comments.some((c) => c.id === commentId) ? comments.map((c) => (c.id === commentId ? update(c) : c)) : comments)),
    ),
  );
}

/**
 * `comment:reaction-added` / `comment:reaction-removed` (#24720) — le chemin
 * SOCKET (iOS réagit par lui) : l'agrégat de l'emoji est ABSOLU. Ma marque ne
 * bouge que pour MON geste, dérivée de l'ACTEUR et du SENS (`action`), jamais
 * d'une liste de réacteurs (#20410).
 */
export function applyCommentReactionEvent(queryClient: QueryClient, payload: unknown, viewerId: string): void {
  if (typeof payload !== 'object' || payload === null) return;
  const p = payload as Partial<CommentReactionUpdateEventData>;
  const count = p.aggregation?.count;
  if (typeof p.postId !== 'string' || typeof p.commentId !== 'string' || typeof p.emoji !== 'string' || typeof count !== 'number') return;
  if (p.action !== 'add' && p.action !== 'remove') return;
  const { emoji, action } = p;
  const mine = p.userId === viewerId ? { mine: action === 'add' } : {};
  rewriteComment(queryClient, p.postId, p.commentId, (c) => withReactionAggregate(c, { emoji, count, ...mine }));
}

/* ------------------------------------------------------------------ #7394 --
 * **`comment:translation-updated` : UN COMMENTAIRE TRADUIT EN DIRECT BASCULE
 * DANS LA LANGUE DU LECTEUR.**
 *
 * La passerelle le diffuse dès que NLLB livre la traduction d'un commentaire
 * (`PostTranslationService.handleCommentTranslationCompleted` →
 * `SocialEventsHandler.broadcastCommentTranslationUpdated`), sous la forme
 * `CommentTranslationUpdatedEventData` : `postId` (la publication qui PORTE le
 * commentaire), `commentId`, `language`, `translation`. iOS l'écoute sur le
 * Flux, la fiche, la feuille de commentaires et le lecteur de stories
 * (`FeedViewModel.applyCommentTranslation` et ses jumelles) ; web-v2 ne
 * l'écoutait NULLE PART — mesuré avant ce lot, comme `comment:added` (#7151).
 * -------------------------------------------------------------------------- */

/**
 * **LA LOI RANGE, LE RÉSOLVEUR ÉLIT** — la traduction entre dans
 * `PostComment.translations`, à sa langue, sans doublon (`mergedTranslations`,
 * le site UNIQUE partagé avec la publication et la légende). Ce que la rangée
 * PEINT est redescendu à chaque rendu par `resolveFeedText` (`comment-row.tsx`),
 * qui parcourt le prisme dans l'ordre et fait concourir la langue d'origine à
 * SON rang : une traduction de rang 2 fait basculer un commentaire écrit hors
 * du prisme, une traduction hors du prisme est rangée sans rien changer.
 *
 * iOS ne tient qu'UNE traduction par commentaire (`translatedContent`) et
 * garde donc l'arrivée à la main (« première arrivée dans le prisme, si
 * l'original n'est pas mieux classé ») — son doc-comment avoue que l'ordre
 * d'arrivée entre deux traductions reste non résolu. Web-v2 tient la CARTE
 * que la passerelle persiste et sert (`translations.<langue>`), comme pour une
 * publication : la prochaine lecture du fil rendrait exactement ce que la
 * fusion vient de ranger, et le rang reste l'affaire du résolveur.
 *
 * **UNE SEULE CAISSE, TROIS HÔTES** (#6484) — `commentsQueryKey(postId)`, sur
 * TOUTES ses pages : la fiche (`routes/post.tsx`) et la feuille partagée par
 * le lecteur de stories et le lecteur des Réels
 * (`components/publication-comments-sheet.tsx`, D-89) montent la même surface
 * (`CommentThread`) sur le même cache. Aucune carte ne peint de commentaire
 * (`FeedPost` ne déclare pas `comments`). Les caisses de RÉPONSES (#8583,
 * `comment-replies.ts`) partagent le préfixe du fil : `commentCacheKeys` les
 * parcourt toutes ici, comme le demandait ce doc-comment avant qu'elles
 * naissent.
 *
 * **UNE RÉÉCRITURE QUI NE CHANGE RIEN N'EST PAS ÉCRITE** (`writeCardCache`) :
 * un commentaire absent du fil, un fil jamais ouvert, une rediffusion du même
 * texte — la caisse reste la même référence, ET une caisse périmée le reste
 * (#7385, #7399).
 */
export function applyCommentTranslation(queryClient: QueryClient, payload: unknown): void {
  const delivery = translationDeliveryOf(payload);
  const p = typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>) : {};
  const { postId, commentId } = p;
  if (delivery === null || !nonEmpty(postId) || !nonEmpty(commentId)) return;

  const keys = commentCacheKeys(queryClient, postId);
  (keys.length === 0 ? [commentsQueryKey(postId)] : keys).forEach((key) =>
    writeCardCache<CommentInfiniteData>(queryClient, key, (data) =>
      mapAllPages(data, (comments) => {
        const held = comments.find((c) => c.id === commentId);
        const translations = held === undefined ? null : mergedTranslations(held.translations, delivery);
        return translations === null ? comments : comments.map((c) => (c === held ? { ...c, translations } : c));
      }),
    ),
  );
}

/* ----------------------------------------------------------------- #18921 --
 * **`comment:media-updated` : LE VOCAL D'UN COMMENTAIRE REÇOIT SA
 * TRANSCRIPTION EN DIRECT.** La passerelle le diffuse quand le pipeline audio
 * d'un média de commentaire a transcrit et traduit
 * (`SocialEventsHandler.broadcastCommentMediaUpdated`) ; il n'était écouté
 * nulle part, et la transcription attendait la relecture du fil. La charge
 * porte le commentaire RELU : seuls la transcription et les pistes de chaque
 * média s'en posent sur la rangée en cache — le reste (texte, cœur du lecteur,
 * compteurs) garde ce que les événements voisins y ont écrit. Le Prisme ne se
 * résout pas ici : la rangée redescend à chaque peinture (`commentPrism`), sur
 * la transcription posée comme sur une traduction de rang inférieur.
 * -------------------------------------------------------------------------- */

type ServedMediaAudio = Pick<FeedMedia, 'transcription' | 'translations'>;

const servedMediaAudioOf = (payload: unknown): { readonly postId: string; readonly commentId: string; readonly media: ReadonlyMap<string, ServedMediaAudio> } | null => {
  const p = typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>) : {};
  const comment = typeof p.comment === 'object' && p.comment !== null ? (p.comment as Record<string, unknown>) : {};
  if (!nonEmpty(p.postId) || !nonEmpty(p.commentId) || comment.id !== p.commentId || !Array.isArray(comment.media)) return null;
  const media = (comment.media as readonly unknown[]).flatMap((item) => {
    const m = typeof item === 'object' && item !== null ? (item as FeedMedia) : undefined;
    return m === undefined || !nonEmpty(m.id) || (m.transcription == null && m.translations == null) ? [] : [[m.id, { transcription: m.transcription ?? null, translations: m.translations ?? null }] as const];
  });
  return media.length === 0 ? null : { postId: p.postId, commentId: p.commentId, media: new Map(media) };
};

const sameAudio = (held: FeedMedia, served: ServedMediaAudio): boolean =>
  JSON.stringify([held.transcription ?? null, held.translations ?? null]) === JSON.stringify([served.transcription, served.translations]);

export function applyCommentMediaUpdated(queryClient: QueryClient, payload: unknown): void {
  const served = servedMediaAudioOf(payload);
  if (served === null) return;
  const enriched = (media: readonly FeedMedia[]): readonly FeedMedia[] => {
    const next = media.map((item) => {
      const audio = served.media.get(item.id);
      return audio === undefined || sameAudio(item, audio) ? item : { ...item, ...audio };
    });
    return next.every((item, i) => item === media[i]) ? media : next;
  };
  commentCacheKeys(queryClient, served.postId).forEach((key) =>
    writeCardCache<CommentInfiniteData>(queryClient, key, (data) =>
      mapAllPages(data, (comments) => {
        const held = comments.find((c) => c.id === served.commentId);
        const media = held?.media == null ? undefined : enriched(held.media);
        return held === undefined || media === undefined || media === held.media ? comments : comments.map((c) => (c === held ? { ...c, media } : c));
      }),
    ),
  );
}
