export type ViewStatsSubject = {
  readonly authorId?: unknown;
  readonly author?: unknown;
  readonly repostOf?: unknown;
};

export function viewStatsOwnerOf(_post: ViewStatsSubject): string | null {
  return null;
}

export function mayReadViewStats(_post: ViewStatsSubject, _viewerId: string | null | undefined): boolean {
  return true;
}

export function withViewStatsFor<T extends object>(post: T, _viewerId: string | null | undefined): T {
  return post;
}
