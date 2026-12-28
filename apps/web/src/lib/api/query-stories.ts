import { useQuery, useQueryClient } from '@tanstack/react-query';

import { cachedCardSeed } from './card-caches';
import { setCommentsDisabled, type CommentSettingOutcome } from './comment-settings';
import { apiDeps } from './deps';
import { performPostGesture, type PostGestureResult } from './feed-gestures';
import { deletePost, editPost, pinPost, type EditPostOutcome, type PostActionOutcome } from './publication-actions';
import { appQueryClient } from './query-client';
import { staleWhileLive } from './return-rereads';
import { stillUp } from './stories-delta';
import { STORY_TRAY_QUERY_KEY, statusMoodsQueryOptions, storyFeedQueryOptions, storyPostQueryOptions, storyTrayQueryOptions, type StatusMoodPost, type StoryTrayPost } from './stories';
import { storyFromCard } from './story-card-sync';
import { performStoryReaction, type StoryReactionResult } from './story-reactions';
import { storyViewedStore } from './story-viewed-store';

import { readingTelemetry } from '@/lib/view/reading-telemetry';

/**
 * **LES REQUÊTES ET LES GESTES DU LECTEUR DE STORIES, SANS LE RESTE DE `query.ts`** (#25632) — `query.ts` assemble
 * les requêtes de TOUTE l'application (envoi, fil, liste, commentaires) : importé par la visionneuse, il emportait
 * 79 modules dans le chemin critique de `/story/:id`, avant son premier média. Ce module ne porte que ce que le
 * lecteur appelle, ses gestes du menu « ⋯ » compris ; `query.ts` le réexporte, et les autres écrans n'ont rien à changer.
 */

/**
 * **LE RAIL DE STORIES** (#6080) — même adaptateur, même `apiDeps`, donc la
 * même règle de source : fixtures ou passerelle, résolu à la CONSTRUCTION.
 *
 * `staleTime` de 60 s : une story vit vingt heures et le plateau n'a
 * aucune raison d'être refetché à chaque retour sur la liste. Connecté, le
 * socket prévient (`story:*`, `status:*`, et le rattrapage de connexion) : cinq
 * minutes (#26647), le filet de ce qu'aucun évènement ne dit. Une story ou une
 * humeur échue se retire à l'affichage, sans relecture.
 */
export function useStoryTray(options: { readonly enabled?: boolean } = {}) {
  return useQuery({
    ...storyTrayQueryOptions(apiDeps),
    staleTime: staleWhileLive(useQueryClient(), 60_000),
    enabled: options.enabled ?? true,
    select: (stories: readonly StoryTrayPost[]) => stillUp(stories, { reader: apiDeps.transport.identity?.() ?? null, now: Date.now() }),
  });
}

/**
 * **LE CORPUS DES HUMEURS** (#5652) — même `apiDeps`, même règle de source
 * que `useStoryTray`, un corpus DISTINCT (`?scope=statuses`, jamais
 * `stories`). Même `staleTime` : une humeur, comme une story, vit une
 * fenêtre courte (une heure — `PostType.STATUS`, `schema.prisma`) et n'a
 * aucune raison d'être refetchée à chaque retour sur la liste.
 */
export function useStatusMoods(options: { readonly enabled?: boolean } = {}) {
  return useQuery({
    ...statusMoodsQueryOptions(apiDeps),
    staleTime: staleWhileLive(useQueryClient(), 60_000),
    enabled: options.enabled ?? true,
    select: (moods: readonly StatusMoodPost[]) => stillUp(moods, { reader: null, now: Date.now() }),
  });
}

/**
 * **LE CORPUS COMPLET DU LECTEUR DE STORIES** (#5817) — même adaptateur,
 * même `apiDeps` que `useStoryTray`. `staleTime: 0` (contrairement au
 * plateau) : le lecteur doit voir une vue tout juste marquée par une AUTRE
 * fenêtre/onglet dès sa prochaine ouverture — cache-first (le rendu part du
 * cache existant sans jamais poser de spinner dessus), mais sans figer une
 * minute de fraîcheur sur un corpus qui change à chaque story regardée.
 */
export function useStoryFeed(options: { readonly enabled?: boolean } = {}) {
  return useQuery({ ...storyFeedQueryOptions(apiDeps), staleTime: 0, enabled: options.enabled ?? true });
}

/**
 * **LA TROISIÈME MARCHE, CÔTÉ ÉCRAN** (#5817, revue-correction, défaut 4) —
 * `enabled` uniquement quand le corpus principal EST arrivé et n'y contient
 * pas la story ciblée (`stories.ts#loadStoryPost`, doc-comment). `retry:
 * false` : un 404 est un VERDICT (D-6, aucun oracle d'existence), jamais une
 * panne réseau à réessayer.
 */
export function useStoryPost(postId: string, options: { readonly enabled: boolean }) {
  const queryClient = useQueryClient();
  const card = cachedCardSeed(queryClient, postId);
  return useQuery({
    ...storyPostQueryOptions({ ...apiDeps, postId }),
    /* LA CARTE DÉJÀ EN MAIN (#22630) — une story reçue en conversation, citée
       ou vue au fil est dans une caisse de cartes : le lecteur s'y ouvre tout
       de suite, j'aime compris (`storyFromCard`), puis la marche se relit. */
    initialData: () => {
      const seed = card.initialData();
      return seed === undefined ? undefined : storyFromCard(seed);
    },
    initialDataUpdatedAt: card.initialDataUpdatedAt,
    enabled: options.enabled,
    retry: false,
    staleTime: 0,
  });
}

/**
 * `markStoryViewedAction` (#5817) — RÉFÉRENCE DE MODULE STABLE (motif
 * `rowAction`), en TROIS temps dont l'ordre est la moitié du travail :
 *
 * 1. **L'AVANCE OPTIMISTE, tout de suite** (`storyViewedStore`) — l'anneau de
 *    la tuile s'éteint à l'instant où la story s'affiche, pas au retour du
 *    réseau (§ Optimistic Updates). C'est le SEUL retour visible du geste
 *    « j'ai regardé » : sans lui, l'anneau s'éteint « tout seul », plus tard.
 * 2. **aucun appel à elle seule** (#26654) : la vue est un événement de la
 *    séance de lecture (`useReadingSession`), qui voyage dans le lot commun —
 *    en quelques secondes ou dès que le lecteur se ferme, avec son identifiant,
 *    et reprise si la page se ferme.
 * 3. une fois la vue ÉCRITE, l'invalidation du **PLATEAU SEUL**
 *    (`STORY_TRAY_QUERY_KEY`), jamais du préfixe entier : relu avant, il
 *    reviendrait avec la story encore à voir.
 *
 * **Pourquoi pas le préfixe** (revue-correction) : `STORIES_QUERY_PREFIX`
 * couvre AUSSI `STORY_FEED_QUERY_KEY`, le corpus que le lecteur est en train
 * de LIRE — et il a un observateur actif, à `staleTime: 0`. L'invalider
 * relançait donc une requête de 50 posts À CHAQUE story affichée, et surtout
 * reclassait les groupes sous le lecteur (le rang dépend de `hasUnseen`, que
 * la lecture fait basculer) : arrivé au bout d'un auteur, `nextPosition` ne
 * trouvait plus de groupe suivant et FERMAIT le lecteur au lieu de passer à
 * l'auteur d'après. Le plateau, lui, n'a aucun observateur pendant la lecture
 * — l'invalidation le marque périmé et il repart frais au retour.
 */
export function markStoryViewedAction(postId: string): void {
  storyViewedStore.getState().markViewed(postId);
  readingTelemetry.afterSent(
    (event) => event.type === 'view' && event.postId === postId,
    () => void appQueryClient.invalidateQueries({ queryKey: STORY_TRAY_QUERY_KEY }),
  );
}

/**
 * `storyReactionAction` — RÉFÉRENCE DE MODULE STABLE (motif `reactAction`) :
 * réagir à la story lue, sur l'instance PARTAGÉE `appQueryClient` — le corpus
 * que `useStoryFeed` observe est celui que le geste bascule, donc le cœur du
 * rail se remplit sans qu'aucun état local n'ait à s'en souvenir.
 */
export function storyReactionAction(storyId: string, emoji?: string): Promise<StoryReactionResult> {
  return performStoryReaction({
    storyId,
    ...(emoji === undefined ? {} : { emoji }),
    deps: { ...apiDeps, queryClient: appQueryClient },
  });
}

/**
 * `storyBookmarkAction` (#22636) — le marque-page du lecteur de stories, MÊME
 * geste que `postGestureAction` sur l'instance PARTAGÉE : `current` est l'état
 * que le lecteur peint, lu seulement si aucune caisse de cartes ne tient la story.
 */
export function storyBookmarkAction(storyId: string, current: boolean): Promise<PostGestureResult> {
  return performPostGesture({ postId: storyId, kind: 'bookmark', current, deps: { ...apiDeps, queryClient: appQueryClient } });
}

/** LES GESTES DU MENU « ⋯ » (#7533) — mêmes références de module stables,
 * sur l'instance partagée du cache : la suppression retire la carte de
 * CHAQUE caisse qui la peint (`removeCardPost`). */
export function deletePostAction(postId: string, reason?: string): Promise<PostActionOutcome> {
  return deletePost({ postId, deps: { ...apiDeps, queryClient: appQueryClient }, ...(reason === undefined ? {} : { reason }) });
}

export function pinPostAction(postId: string): Promise<PostActionOutcome> {
  return pinPost({ postId, deps: { ...apiDeps, queryClient: appQueryClient } });
}

/** FERMER OU ROUVRIR LES COMMENTAIRES (#16541) — même motif : l'optimiste écrit les caisses que les écrans observent. */
export function commentSettingAction(postId: string, disabled: boolean): Promise<CommentSettingOutcome> {
  return setCommentsDisabled({ postId, disabled, deps: { ...apiDeps, queryClient: appQueryClient } });
}

/** MODIFIER LE TEXTE (#7534) — RÉFÉRENCE DE MODULE STABLE, même motif : le
 * cache que le fil observe est celui que le geste patche, optimiste ET
 * réponse servie compris. */
export function editPostAction(postId: string, content: string): Promise<EditPostOutcome> {
  return editPost({ postId, content, deps: { ...apiDeps, queryClient: appQueryClient } });
}
