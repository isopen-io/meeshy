/**
 * #7422 — la liste d'audience d'une COPIE n'est pas celle de son republieur,
 * même quand le balayage a détaché `repostOfId`.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { mayReadAudienceList, withAudienceListFor } from '../audienceList';
import { withCopyMarkers } from '../copyMarker';

const REPOSTER = '507f1f77bcf86cd799439001';
const ORIGIN = '507f1f77bcf86cd799439002';

const detachedCopy = (snapshotAuthorId: string | null) => ({
  id: 'copy-1', authorId: REPOSTER, visibility: 'ONLY', visibilityUserIds: ['x', 'y'], repostOfId: null, snapshotAuthorId,
});

describe('la liste d’audience d’une copie détachée', () => {
  it('la liste choisie par un autre n’est pas servie au republieur', () => {
    expect(mayReadAudienceList(detachedCopy(ORIGIN), REPOSTER)).toBe(false);
    expect(withAudienceListFor(detachedCopy(ORIGIN), REPOSTER)).not.toHaveProperty('visibilityUserIds');
  });

  it('ni quand le marqueur de copie a déjà remplacé l’auteur d’origine', () => {
    expect(withAudienceListFor(withCopyMarkers(detachedCopy(ORIGIN)), REPOSTER)).not.toHaveProperty('visibilityUserIds');
  });

  it('ni celle d’une republication dont seule la racine reste reliée', () => {
    const chained = { ...detachedCopy(null), originalRepostOfId: '507f1f77bcf86cd799439033' };
    expect(withAudienceListFor(chained, REPOSTER)).not.toHaveProperty('visibilityUserIds');
  });

  // EXCEPT unit les exclusions d'un autre à celles du republieur : ni les noms ni leur nombre.
  it.each([{ repostOfId: '507f1f77bcf86cd799439033' }, { snapshotAuthorId: ORIGIN }])('les exclusions unies d’une republication EXCEPT ne sortent ni en liste ni en compte (%j)', (mark) => {
    const served = withAudienceListFor({ ...detachedCopy(null), visibility: 'EXCEPT', visibilityUserIds: ['caché-1', 'mienne'], ...mark }, REPOSTER);
    expect(served).toEqual({ id: 'copy-1', authorId: REPOSTER, visibility: 'EXCEPT', repostOfId: null, snapshotAuthorId: null, ...mark });
  });

  it.each([null, REPOSTER])('la copie de son propre contenu (%s) garde sa liste lisible', (snapshotAuthorId) => {
    expect(withAudienceListFor(detachedCopy(snapshotAuthorId), REPOSTER)).toHaveProperty('visibilityUserIds', ['x', 'y']);
  });
});
