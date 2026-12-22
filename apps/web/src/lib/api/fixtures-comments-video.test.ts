import { describe, expect, test } from 'bun:test';

import { pageOfComments } from './fixtures-comments';
import { POST_VIDEO } from './fixtures-feed';
import { MEDIA_VIDEO_DATA_URI } from './fixtures-media-grid';

/**
 * #21662 — LA VIDÉO D'UN COMMENTAIRE A SA DONNÉE DE DÉMONSTRATION. Sans elle, ni la recette ni une capture
 * n'atteignent la tuile vidéo d'un commentaire (`comment-media.tsx`), et son plein écran reste invisible.
 */
describe('le fil de la publication vidéo du corpus', () => {
  const fil = pageOfComments(POST_VIDEO.id, undefined).comments;

  test('un commentaire porte la WebM de 7 s du corpus, durée servie en millisecondes', () => {
    const videos = fil.flatMap((comment) => (comment.media ?? []).filter((piece) => piece.mimeType === 'video/webm'));
    expect(videos).toHaveLength(1);
    expect(videos[0]?.fileUrl).toBe(MEDIA_VIDEO_DATA_URI);
    expect(videos[0]?.duration).toBe(7_000);
    expect([videos[0]?.width, videos[0]?.height]).toEqual([160, 90]);
  });

  test('le compteur de la publication dit le nombre de commentaires que son fil porte', () => {
    expect(fil.length).toBe(POST_VIDEO.commentCount ?? -1);
  });
});
