import { shiftedCount } from '@/lib/feed/interactions';

/**
 * **LE MARQUE-PAGE D'UNE STORY, LOIS PURES** (#22636) — sur la forme que le
 * lecteur lit (`isBookmarkedByMe`, `bookmarkCount` de son corpus et de sa
 * fiche). Deux écrivains les partagent : le pont carte → lecteur
 * (`lib/api/story-card-sync.ts`, chunk du lecteur) et l'écho
 * `post:bookmarked` (`lib/api/reaction-realtime.ts`, chargé en `import()`).
 * Elles vivent ICI, sans dépendance de cache, pour que le temps réel ne tire
 * pas le pont dans un chunk partagé que le lecteur paierait (mesuré :
 * `story_reader` 18,99 → 23,61 Ko quand `feed-realtime.ts` importait le pont).
 */
export type StoryBookmarkSubject = {
  readonly id: string;
  readonly isBookmarkedByMe?: boolean | null | undefined;
  readonly bookmarkCount?: number | null | undefined;
};

/** Posé ou retiré ; une story déjà dans l'état demandé garde son identité — un second écho ne recompte pas. */
export function withStoryBookmarked<T extends StoryBookmarkSubject>(story: T, change: { readonly storyId: string; readonly on: boolean }): T {
  if (story.id !== change.storyId || (story.isBookmarkedByMe === true) === change.on) return story;
  return { ...story, isBookmarkedByMe: change.on, bookmarkCount: shiftedCount(story.bookmarkCount, change.on ? 1 : -1) };
}

/** Le compte ABSOLU servi par la passerelle remplace l'estimation. */
export function withStoryBookmarkCount<T extends StoryBookmarkSubject>(story: T, served: { readonly storyId: string; readonly count: number }): T {
  return story.id !== served.storyId || story.bookmarkCount === served.count ? story : { ...story, bookmarkCount: served.count };
}
