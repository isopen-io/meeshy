import { describe, expect, it } from 'vitest';
import { dedupeMapPublications, type MapPublicationMarker } from '../types/map-publication';

const repere = (over: Partial<MapPublicationMarker> & { readonly id: string }): MapPublicationMarker => ({
  type: 'POST',
  geoPoint: { type: 'Point', coordinates: [2.35, 48.86] },
  geoPrecision: 'NEIGHBORHOOD',
  geoSource: 'PLACE',
  originCity: 'Paris',
  originCountryCode: 'FR',
  distanceMeters: 120,
  ...over,
});

describe('une publication = un repère sur la carte (#24047)', () => {
  it('un `id` servi deux fois ne rend qu\'un repère, et c\'est le PREMIER qui gagne', () => {
    const pose = repere({ id: 'a', geoPrecision: 'EXACT', distanceMeters: 10 });
    const capture = repere({ id: 'a', geoPrecision: 'CITY', geoSource: 'ORIGIN', distanceMeters: 900 });

    expect(dedupeMapPublications([pose, capture])).toEqual([pose]);
  });

  it('l\'ordre servi est gardé, et des `id` distincts au même lieu restent distincts', () => {
    const a = repere({ id: 'a' });
    const b = repere({ id: 'b', type: 'STATUS' });
    const c = repere({ id: 'c', type: 'REEL' });

    expect(dedupeMapPublications([b, a, b, c, a])).toEqual([b, a, c]);
  });

  it('ne mute pas la liste reçue et garde les champs que le repère ne déclare pas', () => {
    const riche = { ...repere({ id: 'a' }), content: 'bonjour' };
    const entree = [riche, riche] as const;

    const sortie = dedupeMapPublications(entree);

    expect(entree).toHaveLength(2);
    expect(sortie).toEqual([riche]);
    expect(sortie[0]).toBe(riche);
  });

  it('une liste vide reste vide', () => {
    expect(dedupeMapPublications([])).toEqual([]);
  });
});
