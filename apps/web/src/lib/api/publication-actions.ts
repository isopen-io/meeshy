import type { QueryClient } from '@tanstack/react-query';
import * as postsEndpoints from '@meeshy/shared/api/endpoints/posts';

import { POST_CONTENT_MAX_LENGTH } from '@/lib/feed/publication-edit';

import type { DataSource } from './config';
import { findCardPost, findLiveCardPost, invalidateCardPost, mergeServedPost, removeCardPost, replaceCardContent, snapshotCardPost } from './card-caches';
import type { FeedPost } from './feed-pages';
import type { ApiResult, HttpTransport } from './http';
import { outcomeOf } from './outcome';
import { loadPost } from './publication-detail';
import { holdsStory, removeStoryFromCaches, snapshotStory } from './story-caches';
import { STORIES_QUERY_PREFIX } from './stories';
import { rereadWhole } from './whole-reads';

/**
 * **LES GESTES DE L'AUTEUR SUR SA PUBLICATION** (#7533) — ceux du menu « ⋯ »
 * d'une carte du fil, miroir `FeedViewModel.swift` (`deletePost` :1289,
 * `pinPost` :1387). Les routes vivaient côté passerelle
 * (`DELETE /posts/:id`, `POST /posts/:id/pin`) sans aucun appelant web.
 *
 * La passerelle reste l'AUTORITÉ sur « qui peut » : le client ne montre ces
 * entrées qu'à l'auteur (`postMenuEntries`), mais un 403 reste un refus
 * servi, jamais une décision prise ici.
 */
export type PostActionOutcome = 'done' | 'offline' | 'failed';

/**
 * L'ISSUE D'UNE MODIFICATION DE TEXTE (#7534, revue-correction) — `'busy'`
 * EN PLUS de `PostActionOutcome` : un second appel pendant que le PUT du
 * premier vole encore. Distincte de `'done'` (le défaut majeur qu'elle
 * corrige : un second appel rendait `'done'` SANS RIEN ENVOYER, et l'hôte
 * annonçait « Publication modifiée » pour un texte parti nulle part) et de
 * `'failed'` (ce n'est pas un refus SERVI, rejouer une fois le premier
 * revenu peut réussir — jamais un rejeu automatique en tâche de fond, même
 * garde que `'offline'`, § doc-comment d'`editPost`).
 */
export type EditPostOutcome = PostActionOutcome | 'busy';

export type PostActionDeps = {
  readonly source: DataSource;
  readonly transport: HttpTransport;
  readonly queryClient: QueryClient;
};

const outcome = (result: ApiResult<unknown> | null): PostActionOutcome => {
  if (result === null) return 'offline';
  if (result.ok) return 'done';
  return outcomeOf(result) === 'permanent' ? 'failed' : 'offline';
};

const send = (
  deps: PostActionDeps,
  method: 'POST' | 'PUT' | 'DELETE',
  path: string,
  options?: { readonly body?: Readonly<Record<string, unknown>>; readonly fixture?: unknown },
): Promise<ApiResult<unknown> | null> => {
  if (__FIXTURES__ && deps.source === 'fixtures') return Promise.resolve({ ok: true, data: options?.fixture ?? null });
  return deps.transport.request<unknown>({ method, path, ...(options?.body === undefined ? {} : { body: options.body }) }).catch(() => null);
};

/**
 * SUPPRIMER — OPTIMISTE, comme iOS (`posts.removeAll` puis rollback) : la
 * carte quitte TOUS les écrans qui la montrent (`removeCardPost`, le registre
 * des caisses) avant la réponse.
 *
 * **UNE STORY EST AUSSI UNE PUBLICATION** (#6149) — le listing « Mes stories »
 * appelle ce MÊME geste (`deletePostAction`) plutôt que d'en écrire un second :
 * `removeStoryFromCaches` retire la ligne des DEUX corpus de stories et de sa
 * fiche unitaire (aucun effet sur une carte du Flux, qui n'y figure jamais —
 * la garde « rien à écrire » de `story-caches.ts` s'en assure), et un refus l'y
 * repose exactement comme une carte revient au Flux.
 *
 * **RETIRER** (#11150) — le même geste, le MOTIF de la modération en corps
 * (`{ reason }`) ; sans motif, aucun corps : l'auteur supprime comme avant.
 *
 * **UN REFUS REND LA CARTE À SA PLACE** (#11156) — chaque caisse qui la tenait
 * la retrouve (`snapshotCardPost`, `snapshotStory`) : le fil GELÉ des Réels, qui
 * ne se relit jamais, compris. Puis CETTE publication se relit, et elle seule
 * (#26655) : annuler un retrait local ne relit ni le Flux ni les stories.
 */
const removeEverywhere = (queryClient: QueryClient, postId: string): void => {
  removeCardPost(queryClient, postId);
  removeStoryFromCaches(queryClient, postId);
};

/**
 * CE QUE LE SERVEUR TIENT APRÈS UN REFUS — sa version remplace la carte rendue, ou un 404 la retire pour de bon (le DELETE
 * était passé, ou un autre appareil l'avait précédé). Sans réponse, rien ne le dit : les listes qui la portent se relisent
 * dès que possible, comme avant.
 */
async function settleRefusedRemoval(postId: string, deps: PostActionDeps): Promise<void> {
  const served = await loadPost({ source: deps.source, transport: deps.transport, postId }).catch(() => null);
  if (served?.ok === true) {
    replaceCardContent(deps.queryClient, postId, (post) => mergeServedPost(served.data, post));
    return;
  }
  if (served !== null && (served.status === 404 || served.status === 410)) {
    removeEverywhere(deps.queryClient, postId);
    return;
  }
  const inStories = holdsStory(deps.queryClient, postId);
  invalidateCardPost(deps.queryClient, postId);
  if (inStories) void rereadWhole(deps.queryClient, { queryKey: STORIES_QUERY_PREFIX });
}

export async function deletePost(params: { readonly postId: string; readonly deps: PostActionDeps; readonly reason?: string }): Promise<PostActionOutcome> {
  const { postId, deps, reason } = params;
  const restoreCard = snapshotCardPost(deps.queryClient, postId);
  const restoreStory = snapshotStory(deps.queryClient, postId);
  removeEverywhere(deps.queryClient, postId);

  const result = outcome(await send(deps, 'DELETE', postsEndpoints.byPostId(postId), reason === undefined ? undefined : { body: { reason } }));
  if (result === 'done') {
    if (__FIXTURES__ && deps.source === 'fixtures') (await import('./fixture-story-removals')).recordFixtureRemoval(postId);
    /* UNE RELECTURE PENDANT LE VOL (revue-correction #6149) — une autre
       suppression refusée, un `story:viewed`, un retour au premier plan :
       elle a pu rapporter la publication que le serveur n'avait pas encore
       retirée. La confirmation RÉAPPLIQUE le retrait — idempotent, et sans
       effet (garde « rien à écrire ») quand aucune caisse ne l'a rapportée. */
    removeEverywhere(deps.queryClient, postId);
    return result;
  }
  restoreCard();
  restoreStory();
  void settleRefusedRemoval(postId, deps);
  return result;
}

/** ÉPINGLER sur son profil — iOS n'offre que l'épinglage depuis le fil (la
 * carte ne porte pas l'état épinglé), le web fait de même. */
export async function pinPost(params: { readonly postId: string; readonly deps: PostActionDeps }): Promise<PostActionOutcome> {
  return outcome(await send(params.deps, 'POST', postsEndpoints.byPostIdPin(params.postId)));
}

/** Le TEXTE de `source` (et ses traductions) posé sur `post`, qui garde tout
 * le reste. Spreads CONDITIONNELS : sous `exactOptionalPropertyTypes`, un
 * champ ABSENT de `source` redevient absent, jamais `undefined`. */
const withTextOf = (post: FeedPost, source: FeedPost): FeedPost => {
  const { content: _content, translations: _translations, ...rest } = post;
  return {
    ...rest,
    ...(source.content === undefined ? {} : { content: source.content }),
    ...(source.translations === undefined ? {} : { translations: source.translations }),
  };
};

/** UN SEUL VOL D'ÉDITION À LA FOIS, PAR PUBLICATION — miroir `isHeartInFlight`
 * (`FeedPostCard.swift:974`), même garde que `performCommentEdit`
 * (`comment-gestures.ts`) : un second appel pendant le premier croiserait
 * deux `PUT` sur la même publication. */
const editInFlight = new Set<string>();

/**
 * MODIFIER LE TEXTE — OPTIMISTE, retour en arrière EXACT sur refus (#7534),
 * miroir `FeedViewModel.updatePost` (`:1325-1370`) et la route réelle
 * `PUT posts.byPostId` (`core.ts:513-661`, corps `UpdatePostSchema`
 * — `{ content }` SEUL, cette tranche ne portant que le texte). Aucun
 * `X-Client-Mutation-Id` : cette route ne passe pas par `withMutationLog`
 * (`core.ts:401` ne l'applique qu'à `POST /posts`).
 *
 * `translations: {}` — LE TEXTE A CHANGÉ, les traductions décrivaient
 * l'ANCIEN contenu (miroir serveur, `PostService.ts` : « Text changed → the
 * existing translations describe the OLD content » — et
 * `FeedViewModel.updatePost:1343-1344`, `optimistic.translations = nil`).
 *
 * **AUCUNE FILE HORS LIGNE** (contrairement à un envoi de message,
 * `send/outbox-store.ts`) : une modification perdue au retour du réseau doit
 * rester VISIBLE et RETENTABLE par l'auteur — la feuille d'édition
 * (`publication-edit-sheet.tsx`) reste ouverte sur `'offline'` et rejoue le
 * MÊME texte via « Réessayer », plutôt qu'une reprise silencieuse en tâche de
 * fond sur un contenu qu'on n'a peut-être plus envie de publier ainsi.
 *
 * SEUL LE FIL GELÉ DES RÉELS (D-66) ÉCHAPPE À L'ÉCRITURE — `replaceCardContent`
 * (le registre, `card-caches.ts`), jamais `updateCardPost` : même périmètre
 * qu'`applyPostUpdated` (`feed-realtime.ts`), qu'iOS ne câble pas non plus sur
 * `postUpdated` pour son pager de Réels.
 */
export async function editPost(params: { readonly postId: string; readonly content: string; readonly deps: PostActionDeps }): Promise<EditPostOutcome> {
  const { postId, deps } = params;
  const content = params.content.trim();
  if (content === '' || content.length > POST_CONTENT_MAX_LENGTH) return 'failed';

  /* L'« AVANT » se lit d'abord dans une caisse VIVANTE (`findLiveCardPost`) :
     le fil gelé des Réels peut tenir un texte périmé (revue-correction
     #7534). Il ne sert que s'il est SEUL à tenir la carte — c'est alors le
     seul texte que l'auteur ait sous les yeux. */
  const held = findLiveCardPost(deps.queryClient, postId) ?? findCardPost(deps.queryClient, postId);
  if (held === undefined) return 'failed';
  /* `UpdatePostSchema` refuse un corps qui ne change RIEN (« Nothing to
     update », miroir `UpdateCommentSchema`) — et un aller-retour qui ne
     change rien n'a de toute façon aucune raison de partir. Ce test précède
     la garde de vol : `held` porte déjà l'optimiste du PUT en cours (posé
     SYNCHRONE ci-dessous), donc un texte qui l'égale est un rejeu du MÊME
     appel — `'done'` est alors juste, sans en envoyer un second. */
  if (content === (held.content ?? '').trim()) return 'done';

  /* UN SECOND texte pendant le vol du premier (revue-correction #7534,
     défaut majeur 1) — la ligne au-dessus vient d'écarter le cas où il
     s'agirait du MÊME texte, donc atteindre cette garde prouve que le texte
     DIFFÈRE de celui déjà en vol. Ce n'était PAS le cas avant ce correctif :
     `'done'` s'y rendait quel que soit le texte, et l'hôte annonçait un
     succès pour un contenu parti nulle part. `'busy'` ne touche ni la caisse
     ni le réseau — le brouillon en vol reste seul jusqu'à son issue. */
  if (editInFlight.has(postId)) return 'busy';
  editInFlight.add(postId);

  try {
    replaceCardContent(deps.queryClient, postId, (post) => ({ ...post, content, translations: {} }));

    const result = await send(deps, 'PUT', postsEndpoints.byPostId(postId), {
      body: { content },
      fixture: { ...held, content, translations: {} },
    });

    if (result !== null && result.ok) {
      /* Une passerelle qui rend autre chose qu'une publication ne doit pas
         effacer ce qu'on vient d'écrire — même garde que `performCommentEdit`. */
      const served = result.data;
      if (served !== null && typeof served === 'object' && typeof (served as { readonly id?: unknown }).id === 'string') {
        replaceCardContent(deps.queryClient, postId, (post) => mergeServedPost(served as FeedPost, post));
      }
      return 'done';
    }

    /* LE RETOUR EXACT DE CE QUE LE GESTE A FAIT, ET DE RIEN D'AUTRE
       (revue-correction #7534) — `content` et `translations` reprennent leur
       valeur LUE au départ ; tout le reste de chaque caisse reste tel
       qu'elle le tient. Entre le tap et le refus, un cœur, un signet ou un
       compte servi ont pu bouger la carte : reposer l'instantané ENTIER les
       défaisait, et recopiait sur la fiche l'objet d'une AUTRE caisse. */
    replaceCardContent(deps.queryClient, postId, (post) => withTextOf(post, held));
    return outcome(result);
  } finally {
    editInFlight.delete(postId);
  }
}
