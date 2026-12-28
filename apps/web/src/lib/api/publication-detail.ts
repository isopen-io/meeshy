import * as postsEndpoints from '@meeshy/shared/api/endpoints/posts';
import type { QueryClient } from '@tanstack/react-query';

import { holdViewerPoints } from '@/lib/feed/viewer-points';

import { unwrap } from './client';
import type { DataSource } from './config';
import { CANVAS_CAPS_HEADERS, type FeedPost } from './feed-pages';
import type { ApiResult, HttpTransport } from './http';
import { readsPublication } from './publication-reads';

/**
 * LE PORT DU DÉTAIL D'UNE PUBLICATION (#6278) — `GET posts.byPostId`
 * (`services/gateway/src/routes/posts/core.ts:476`, requiredAuth). La
 * passerelle applique l'ACL de `getPostById` : « n'existe pas » et « hors
 * audience » rendent le MÊME 404 `POST_NOT_FOUND` (D-6), et le port le
 * remonte tel quel. Le corps servi porte l'état du lecteur sous les mêmes noms
 * que le fil (`isLikedByMe`, `isBookmarkedByMe` — `PostService.ts:872-873`),
 * donc la carte et les gestes du fil s'y appliquent sans traduction.
 *
 * Le fichier s'appelle `publication-detail`, jamais `post-detail` : la règle
 * racine `post-*` (`.gitignore:203`) ignore tout fichier de ce préfixe (D-47).
 */
export type PublicationDeps = { readonly source: DataSource; readonly transport: HttpTransport };

/** Une clé PAR publication, préfixe `posts` — jamais sous `FEED_QUERY_KEY` :
 * invalider le fil ne doit pas relancer chaque détail ouvert, et l'inverse. */
export const postQueryKey = (postId: string) => ['posts', postId] as const;

export async function loadPost(
  params: PublicationDeps & { readonly postId: string; readonly signal?: AbortSignal },
): Promise<ApiResult<FeedPost>> {
  if (__FIXTURES__ && params.source === 'fixtures') {
    /* Le corpus des Réels (#6457) est lisible par identifiant, comme la
       passerelle lit toute publication : un lien `/reels?seed=<id>` démarre
       sur son réel même quand le Flux ne l'a jamais servi. La publication
       que cite le fil `c-carte-publication` (#21167) se lit de même. */
    const [{ FEED_POSTS }, { REEL_POSTS }, { CONTENT_CARD_POSTS }] = await Promise.all([
      import('./fixtures-feed'),
      import('./fixtures-reels'),
      import('./fixtures-content-card'),
    ]);
    const found = [...FEED_POSTS, ...REEL_POSTS, ...CONTENT_CARD_POSTS].find((post) => post.id === params.postId);
    return found === undefined
      ? { ok: false, status: 404, error: 'Post not found', code: 'POST_NOT_FOUND' }
      : { ok: true, data: found };
  }
  return params.transport.request<FeedPost>({
    method: 'GET',
    path: postsEndpoints.byPostId(params.postId),
    headers: CANVAS_CAPS_HEADERS,
    ...(params.signal !== undefined ? { signal: params.signal } : {}),
  });
}

/**
 * **CINQ MINUTES DE FRAÎCHEUR** (#6974) — une publication est un objet PUBLIÉ :
 * son texte, ses médias et son auteur ne changent plus. Ce qui bouge — les
 * compteurs et l'état du lecteur — est déjà tenu SANS relecture : le
 * registre des caisses de cartes (`card-caches.ts`, #7341) écrit cette
 * clé-là avec toutes les autres pour aimer, enregistrer, commenter, partager
 * et le compte servi, et l'invalide quand la passerelle refuse
 * (`invalidateCardPost`). Le défaut de l'application (30 s,
 * `query-client.ts:234`) relisait donc la publication entière à chaque retour
 * de focus.
 *
 * **Ce que la fenêtre coûte** : depuis #7227, `post:liked`, `:unliked` et
 * `:bookmarked` écrivent cette clé aussi (`feed-realtime.ts`, par le
 * registre) ; seule une modification que la passerelle ne DIFFUSE pas peut
 * attendre la fenêtre.
 *
 * **La fenêtre est resserrée dans `usePost`, et c'est assumé** : `usePost`
 * (`query.ts`) repose la sienne APRÈS avoir répandu cette fabrique —
 * cache-first par `initialData` (la carte de n'importe quelle caisse du
 * registre, datée de sa caisse — `cachedCardSeed`, #7384), relue en fond sauf
 * si la fiche vient de l'être par cette route (`publication-reads.ts`,
 * #26655) : le `persister` note la lecture. La valeur ci-dessous
 * gouverne donc la GRAINE des Réels (`routes/reels.tsx`, qui
 * ne repose rien : une graine amorcée d'une caisse de moins de cinq minutes
 * n'est pas relue), et tout consommateur à venir.
 */
export const PUBLICATION_STALE_TIME = 5 * 60_000;

export function postQueryOptions(deps: PublicationDeps & { readonly postId: string }, now: () => number = Date.now) {
  return {
    queryKey: postQueryKey(deps.postId),
    structuralSharing: holdViewerPoints,
    staleTime: PUBLICATION_STALE_TIME,
    queryFn: ({ signal }: { readonly signal: AbortSignal }) => loadPost({ ...deps, signal }).then(unwrap),
    persister: <TContext extends { readonly client: QueryClient }>(read: (context: TContext) => FeedPost | Promise<FeedPost>, context: TContext, query: object): Promise<FeedPost> =>
      readsPublication(context.client, query, now, () => read(context)),
  };
}
