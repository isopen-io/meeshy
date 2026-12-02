/**
 * L'ÉTAT DU LECTEUR sur une publication (#21166) — ce que la carte d'une
 * publication en conversation (#21165) lit pour allumer ses trois compteurs :
 * le cœur (`isLikedByMe`), l'œil (`isViewedByMe`) et le favori
 * (`isBookmarkedByMe`).
 */
import { describe, expect, it } from 'vitest';

import { postViewerStateSchema } from '../types/post-viewer-state';

const servedToReader = {
  id: '65a1b2c3d4e5f60718293a4b',
  likeCount: 3,
  isLikedByMe: true,
  currentUserReactions: ['❤️'],
  isBookmarkedByMe: false,
  isRepostedByMe: false,
  isViewedByMe: true,
};

describe('postViewerStateSchema — le contrat des trois états du lecteur', () => {
  it('lit les quatre états d’origine et la vue', () => {
    expect(postViewerStateSchema.parse(servedToReader)).toEqual({
      isLikedByMe: true,
      currentUserReactions: ['❤️'],
      isBookmarkedByMe: false,
      isRepostedByMe: false,
      isViewedByMe: true,
    });
  });

  it('lit la réponse d’une passerelle plus ancienne, sans `isViewedByMe` : absent veut dire « inconnu », jamais « pas vue »', () => {
    const { isViewedByMe: _absent, ...older } = servedToReader;
    const parsed = postViewerStateSchema.parse(older);
    expect(parsed.isViewedByMe).toBeUndefined();
    expect('isViewedByMe' in parsed).toBe(false);
  });

  it('refuse un état du mauvais type plutôt que de le lire faux', () => {
    expect(postViewerStateSchema.safeParse({ ...servedToReader, isViewedByMe: 'yes' }).success).toBe(false);
    expect(postViewerStateSchema.safeParse({ ...servedToReader, isLikedByMe: undefined }).success).toBe(false);
  });
});
