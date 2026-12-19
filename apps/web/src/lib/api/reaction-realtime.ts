import type { QueryClient } from '@tanstack/react-query';

import { withStoryBookmarkCount, withStoryBookmarked } from '@/lib/stories/bookmark';
import { STORY_DEFAULT_REACTION, toggleStoryReaction, type StoryReactionPlan, type StoryReactionSubject } from '@/lib/stories/reaction';

import { STORY_FEED_QUERY_KEY, storyPostQueryKey, type StoryFeedPost } from './stories';

/**
 * **`story:reacted` / `story:unreacted` — LE RAIL SUIT EN DIRECT (#7227,
 * W8).** La passerelle les diffuse depuis toujours
 * (`SocialEventsHandler.ts:446,450`) ; `socket.ts` ne les écoutait pas.
 *
 * **CE MODULE EST SÉPARÉ DE `lib/stories/reaction.ts` / `lib/api/story-
 * reactions.ts` DÉLIBÉRÉMENT** — les deux sont importés STATIQUEMENT par
 * `routes/story.tsx` (le lecteur plein écran, chunk `story_reader`,
 * `budgets.json`, plafond 11 Ko déjà serré) pour le geste INTERACTIF du
 * lecteur (`toggleStoryReaction`, l'optimiste ±1). La loi d'APPLICATION d'un
 * événement socket ne sert que l'écouteur temps réel, chargé en `import()`
 * (D-98, motif `comment:added`/`publication-comments.ts`) : la fusionner
 * dans les fichiers ci-dessus ferait payer au lecteur une loi qu'il n'exerce
 * jamais — MESURÉ : 9,76 → 11,02 Ko, DÉPASSEMENT du plafond, avant cette
 * extraction.
 */

/**
 * **LA JUMELLE SERVIE de `toggleStoryReaction`** (`lib/stories/reaction.ts`).
 *
 * `toggleStoryReaction` sert l'OPTIMISTE local (delta ±1, bascule
 * inconditionnelle) : c'est le lecteur qui vient d'agir, il sait déjà quel
 * emoji est sien. Un événement socket diffère sur les DEUX axes :
 *
 *  - **le compte est ABSOLU** (`likeCount`, miroir de `PostLikedEventData` —
 *    même garantie de convergence sous double livraison ou événement manqué
 *    qu'un `±1` local n'offre pas) ;
 *  - **`currentUserReactions` ne bascule QUE pour le geste du LECTEUR** (un
 *    autre de SES appareils) : l'événement est diffusé à TOUT le monde, et le
 *    cœur d'un AUTRE ne doit jamais remplir le mien (même garde que
 *    `post:liked`, `feed/interactions.ts#togglePost`).
 *
 * **`likeCount` SE POSE SUR `reactionCount`, ET CE SONT DEUX COLONNES**
 * (revue-correction W8, #7227) — `Post.likeCount` et `Post.reactionCount`
 * (`schema.prisma:3443,3456`) sont distinctes, et la voie qui ÉMET
 * `story:reacted`/`story:unreacted` — `POST|DELETE /posts/:id/like`,
 * `PostService.likePost`/`unlikePost` — n'écrit QUE `likeCount` ; seule la
 * voie socket `post:reaction-add` (`PostReactionService:357`) les synchronise.
 * Le rail affiche pourtant `reactionCount` (`stories.ts:224`, peint par
 * `routes/story.tsx:970`). On pose ici le compte DIFFUSÉ parce qu'il est le
 * seul VRAI — il compte les lignes `PostReaction` relues — pendant que la
 * colonne servie au chargement peut être en retard. **La divergence est
 * SERVEUR, pas cliente** : l'aligner demande que `likePost` écrive aussi
 * `reactionCount`, ce qui est un lot de passerelle, pas de ce lot.
 */
export function applyServedStoryReaction<T extends StoryReactionSubject>(
  story: T,
  change: {
    readonly storyId: string;
    readonly emoji: string;
    readonly likeCount: number;
    readonly plan: StoryReactionPlan;
    readonly byViewer: boolean;
  },
): T {
  if (story.id !== change.storyId) return story;
  const countChanged = story.reactionCount !== change.likeCount;
  if (!change.byViewer) return countChanged ? { ...story, reactionCount: change.likeCount } : story;

  const mine = story.currentUserReactions ?? [];
  const has = mine.includes(change.emoji);
  if (has === (change.plan === 'add') && !countChanged) return story;
  const next = change.plan === 'add' ? [...mine, change.emoji] : mine.filter((e) => e !== change.emoji);
  return { ...story, currentUserReactions: has === (change.plan === 'add') ? mine : next, reactionCount: change.likeCount };
}

/**
 * LA GARDE — vérifie ce dont `applyServedStoryReaction` dépend : un id de
 * story, un emoji, un `likeCount` FINI (la borne basse d'un compteur négatif
 * n'a pas de sens et signale une charge malformée plutôt qu'un vrai retrait).
 */
export function isStoryReactionEvent(
  payload: unknown,
): payload is { readonly storyId: string; readonly userId: string; readonly emoji: string; readonly likeCount: number } {
  if (typeof payload !== 'object' || payload === null) return false;
  const p = payload as Record<string, unknown>;
  return (
    typeof p.storyId === 'string' &&
    typeof p.userId === 'string' &&
    typeof p.emoji === 'string' &&
    typeof p.likeCount === 'number' &&
    Number.isFinite(p.likeCount)
  );
}

/**
 * L'APPLICATION — une charge invalide ne change rien et ne lève pas
 * (`socket.ts` route, il ne juge pas) ; un corpus jamais chargé n'est pas
 * fabriqué (même discipline que `applyCommentAdded`, `publication-comments.ts`).
 *
 * **LES DEUX CACHES, EN UN GESTE** (revue-correction W8, #7227) — une story
 * vit dans le corpus du plateau (`STORY_FEED_QUERY_KEY`, les 50 plus
 * récentes) OU dans la TROISIÈME MARCHE de la cascade (`storyPostQueryKey`,
 * celle qu'on atteint par LIEN), parfois les deux. Le port du GESTE tient
 * déjà les deux depuis #7120 (`story-reactions.ts#applyStoryReactionEverywhere`,
 * dont le doc-comment nomme le prix de n'en tenir qu'un : « la requête
 * partait, la passerelle enregistrait, **et l'écran ne bougeait pas d'un
 * pixel** ») ; sa jumelle SERVIE n'en connaissait qu'un, et le rail d'une
 * story de lien restait au chiffre d'avant pendant que les autres bougeaient.
 *
 * L'updater qui rend sa donnée INCHANGÉE fait renoncer `setQueryData` : un
 * cache qui n'a pas cette story n'en reçoit pas une.
 */
export function applyStoryReactionEvent(
  queryClient: QueryClient,
  payload: unknown,
  params: { readonly viewerId: string; readonly plan: StoryReactionPlan },
): void {
  if (!isStoryReactionEvent(payload)) return;
  const change = {
    storyId: payload.storyId,
    emoji: payload.emoji,
    likeCount: payload.likeCount,
    plan: params.plan,
    byViewer: payload.userId === params.viewerId,
  };
  writeReaderStory(queryClient, change.storyId, (story) => applyServedStoryReaction(story, change));
}

/**
 * **`post:liked` / `post:unliked` ATTEIGNENT LE LECTEUR (#22635)** — le cœur
 * posé ou retiré depuis un AUTRE appareil arrivait aux caisses de CARTES
 * (`feed-realtime.ts#applyServedLike`) et jamais au corpus ni à la fiche du
 * lecteur, qui gardaient « pas aimée » au compte d'avant. Même loi que
 * `story:reacted` : compte ABSOLU, et mes réactions ne bougent que pour MON
 * geste.
 */
export function applyServedStoryLike(
  queryClient: QueryClient,
  change: { readonly storyId: string; readonly emoji: string | undefined; readonly on: boolean; readonly byViewer: boolean; readonly likeCount: number },
): void {
  /* Sans emoji, le défaut de `LikeSchema` — celui que la passerelle a posé. */
  const served = { storyId: change.storyId, emoji: change.emoji ?? STORY_DEFAULT_REACTION, likeCount: change.likeCount, byViewer: change.byViewer, plan: change.on ? 'add' : 'remove' } as const;
  writeReaderStory(queryClient, change.storyId, (story) => applyServedStoryReaction(story, served));
}

/**
 * **`post:reaction-added` / `post:reaction-removed` ATTEIGNENT LE LECTEUR
 * (#22635)** — la jumelle par emoji. Son `aggregation.count` compte UN emoji,
 * jamais le total que le lecteur affiche (`reactionCount`) : le poser
 * fausserait le compteur dès qu'une story porte deux emojis. Seul MON geste
 * (un autre de mes appareils) entre donc, par la bascule idempotente de
 * l'optimiste — un rejeu ne recompte pas.
 */
export function applyViewerStoryReaction(
  queryClient: QueryClient,
  change: { readonly storyId: string; readonly emoji: string; readonly plan: StoryReactionPlan; readonly byViewer: boolean },
): void {
  if (!change.byViewer) return;
  writeReaderStory(queryClient, change.storyId, (story) => toggleStoryReaction(story, change));
}

/**
 * **`post:bookmarked` ATTEINT LE LECTEUR (#22636)** — le signet posé ou
 * retiré depuis un AUTRE de mes appareils n'écrivait que les caisses de
 * CARTES (`feed-realtime.ts#applyServedBookmark`) : le lecteur gardait son
 * marque-page d'avant. L'événement est PERSONNEL (émis aux seuls sockets de
 * l'auteur du geste), donc il décrit toujours le lecteur ; le compte, quand il
 * est servi, est ABSOLU (miroir iOS `StoryViewerParticipation.applyServer`).
 */
export function applyServedStoryBookmark(
  queryClient: QueryClient,
  change: { readonly storyId: string; readonly on: boolean; readonly bookmarkCount: number | undefined },
): void {
  const { storyId, bookmarkCount } = change;
  writeReaderStory(queryClient, storyId, (story) => {
    const toggled = withStoryBookmarked(story, { storyId, on: change.on });
    return bookmarkCount === undefined ? toggled : withStoryBookmarkCount(toggled, { storyId, count: bookmarkCount });
  });
}

/**
 * Le corpus et la fiche du lecteur — le parcours de
 * `story-card-sync.ts#writeReaderStories`, tenu ici sans importer le pont : un
 * écouteur temps réel qui tire le pont en fait un chunk partagé que le lecteur
 * paie (mesuré par `feed-realtime.ts` : `story_reader` 18,99 → 23,61 Ko).
 */
function writeReaderStory(queryClient: QueryClient, storyId: string, update: (story: StoryFeedPost) => StoryFeedPost): void {
  queryClient.setQueryData<readonly StoryFeedPost[]>(STORY_FEED_QUERY_KEY, (stories) => {
    if (stories === undefined) return stories;
    const next = stories.map(update);
    return next.some((story, at) => story !== stories[at]) ? next : stories;
  });
  queryClient.setQueryData<StoryFeedPost>(storyPostQueryKey(storyId), (story) => (story === undefined ? story : update(story)));
}
