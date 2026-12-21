/**
 * @jest-environment node
 *
 * PostService — la VILLE d'origine accompagne chaque publication, et la carte
 * plante le LIEU quand l'auteur en nomme un, la ville sinon.
 */

import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { PostService } from '../../services/PostService';
import { MediaService } from '../../services/MediaService';
import { PostType, PostVisibility } from '@meeshy/shared/prisma/client';
import { createMockPrisma, makePost, createMockPostReactionService } from './post-service-mocks';

jest.mock('../../services/posts/PostAudioService', () => ({
  PostAudioService: { shared: { processPostAudio: jest.fn().mockReturnValue(Promise.resolve()) }, init: jest.fn() },
}));

const storedPrivacy = jest.fn<() => Promise<Map<string, Record<string, boolean>>>>();
jest.mock('../../services/preferences/privacy-cache.js', () => ({
  loadPrivacyPreferencesCached: () => storedPrivacy(),
}));

const cityCell = { type: 'Point', coordinates: [2.3, 48.9] };
const deviceInCourbevoie = { latitude: 48.8973, longitude: 2.2531, city: 'Courbevoie', countryCode: 'FR' };

describe('PostService — position d’origine (ville) des publications', () => {
  let prisma: ReturnType<typeof createMockPrisma>;
  let service: PostService;

  beforeEach(() => {
    jest.clearAllMocks();
    storedPrivacy.mockResolvedValue(new Map());
    prisma = createMockPrisma();
    prisma.post.create.mockImplementation(async (args: any) => makePost({ id: 'p-1', ...args.data }));
    service = new PostService(prisma, new MediaService(), undefined, createMockPostReactionService());
  });

  const created = () => prisma.post.create.mock.calls[0][0].data;
  const base = { type: PostType.POST, visibility: PostVisibility.PUBLIC, content: 'hello' };

  it('sans lieu, place la publication sur la VILLE et n’écrit jamais la position précise', async () => {
    await service.createPost({ ...base, originPosition: deviceInCourbevoie }, 'user-1');

    expect(created()).toMatchObject({
      geoPoint: cityCell, geoPrecision: 'CITY', geoSource: 'ORIGIN',
      originGeoPoint: cityCell, originCity: 'Courbevoie', originCountryCode: 'FR',
    });
    expect(JSON.stringify(created())).not.toContain('48.8973');
  });

  it('avec un lieu, la carte plante le LIEU et la ville reste à côté', async () => {
    await service.createPost({
      ...base,
      originPosition: deviceInCourbevoie,
      location: { latitude: 48.8584, longitude: 2.2945, name: 'Tour Eiffel' },
    }, 'user-1');

    expect(created()).toMatchObject({
      geoPoint: { type: 'Point', coordinates: [2.29, 48.86] }, geoPrecision: 'NEIGHBORHOOD', geoSource: 'PLACE',
      originGeoPoint: cityCell, originCity: 'Courbevoie',
    });
  });

  it('respecte l’auteur qui a coupé « Joindre ma ville à mes publications »', async () => {
    storedPrivacy.mockResolvedValue(new Map([['user-1', { attachCityToPublications: false }]]));
    await service.createPost({ ...base, originPosition: deviceInCourbevoie }, 'user-1');

    expect(created()).not.toHaveProperty('originGeoPoint');
    expect(created()).not.toHaveProperty('originCity');
    expect(created()).not.toHaveProperty('geoPoint');
  });

  it('retient l’origine quand les préférences sont illisibles (fail-closed)', async () => {
    storedPrivacy.mockRejectedValue(new Error('mongo down'));
    await service.createPost({ ...base, originPosition: deviceInCourbevoie }, 'user-1');

    expect(created()).not.toHaveProperty('originGeoPoint');
  });

  it('ne lit pas les préférences quand aucune origine n’est envoyée', async () => {
    await service.createPost(base, 'user-1');

    expect(storedPrivacy).not.toHaveBeenCalled();
    expect(created()).not.toHaveProperty('geoPoint');
  });

  it('retirer le lieu d’une publication la rend à sa ville d’origine', async () => {
    const authorId = '0a0a0a0a0a0a0a0a0a0a0a01';
    prisma.post.findFirst.mockResolvedValue(makePost({
      authorId, type: 'POST', media: [],
      metadata: { location: { latitude: 48.8584, longitude: 2.2945 } },
      geoPoint: { type: 'Point', coordinates: [2.29, 48.86] }, geoPrecision: 'NEIGHBORHOOD', geoSource: 'PLACE',
      originGeoPoint: cityCell,
    }));
    prisma.post.update.mockResolvedValue(makePost());

    await service.updatePost('post-1', authorId, { location: null });

    expect(prisma.post.update.mock.calls[0][0].data).toMatchObject({ geoPoint: cityCell, geoPrecision: 'CITY', geoSource: 'ORIGIN' });
  });
});
