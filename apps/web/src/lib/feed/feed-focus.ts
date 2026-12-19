/**
 * **LE FEED POSITIONNÉ SUR UNE PUBLICATION** (#21307, parapluie #21305) —
 * toucher la carte d'une publication ouvre le Feed sur elle, jamais son
 * détail : `/feed?post=<id>` met la publication en tête, et le fil continue
 * dessous, sans la répéter. La publication vient du cache des cartes d'abord
 * (`contentPostQueryOptions`), donc elle paraît sans attendre le réseau.
 */
export const FEED_FOCUS_PARAM = 'post';

export function focusedFeedOrder<T extends { readonly id: string }>(posts: readonly T[], focused: T | undefined): readonly T[] {
  if (focused === undefined) return posts;
  return [focused, ...posts.filter((post) => post.id !== focused.id)];
}
