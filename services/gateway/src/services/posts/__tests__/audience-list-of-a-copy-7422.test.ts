/**
 * #7422 — la liste d'audience d'une COPIE n'est pas celle de son republieur,
 * même quand le balayage a détaché `repostOfId`.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { mayReadAudienceList, withAudienceListFor } from '../audienceList';
import { withCopyMarkers, withoutAudienceVerdict } from '../copyMarker';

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

  it('ni quand l’œuvre est à soi et l’audience à un autre, ni quand on ne sait pas de qui elle vient', () => {
    const returned = { ...detachedCopy(REPOSTER), audienceAuthorId: ORIGIN };
    expect(withAudienceListFor(returned, REPOSTER)).not.toHaveProperty('visibilityUserIds');
    expect(withAudienceListFor(detachedCopy(REPOSTER), REPOSTER)).not.toHaveProperty('visibilityUserIds');
  });

  it('la composition de la charge retire la liste avec les colonnes qui la jugent, et ne nomme personne', () => {
    const served = withCopyMarkers({ ...detachedCopy(REPOSTER), audienceAuthorId: ORIGIN });
    expect(served).toEqual({ id: 'copy-1', authorId: REPOSTER, visibility: 'ONLY', repostOfId: null });
  });

  // La liste d'une diffusion ROUTE encore l'événement : elle reste, avec le seul verdict, que l'émission retire.
  it('une diffusion garde la liste pour ses destinataires, et le verdict pour l’écho de l’auteur', () => {
    const wire = withCopyMarkers({ ...detachedCopy(REPOSTER), audienceAuthorId: ORIGIN }, { routesAudience: true });
    expect(wire).toHaveProperty('visibilityUserIds', ['x', 'y']);
    expect(JSON.stringify(wire)).not.toContain(ORIGIN);
    expect(withAudienceListFor(wire, REPOSTER)).not.toHaveProperty('visibilityUserIds');
    expect(withoutAudienceVerdict(wire)).toEqual({ id: 'copy-1', authorId: REPOSTER, visibility: 'ONLY', visibilityUserIds: ['x', 'y'], repostOfId: null });
  });

  // EXCEPT unit les exclusions d'un autre à celles du republieur : ni les noms ni leur nombre.
  it.each([{ repostOfId: '507f1f77bcf86cd799439033' }, { snapshotAuthorId: ORIGIN }])('les exclusions unies d’une republication EXCEPT ne sortent ni en liste ni en compte (%j)', (mark) => {
    const served = withAudienceListFor({ ...detachedCopy(null), visibility: 'EXCEPT', visibilityUserIds: ['caché-1', 'mienne'], ...mark }, REPOSTER);
    expect(served).toEqual({ id: 'copy-1', authorId: REPOSTER, visibility: 'EXCEPT', repostOfId: null, snapshotAuthorId: null, ...mark });
  });

  it.each([null, REPOSTER])('la copie de son propre contenu (%s) garde sa liste lisible', (own) => {
    expect(withAudienceListFor({ ...detachedCopy(own), audienceAuthorId: own }, REPOSTER)).toHaveProperty('visibilityUserIds', ['x', 'y']);
  });
});
