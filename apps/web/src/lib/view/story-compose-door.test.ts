import { describe, expect, test } from 'bun:test';

import type { StoryPlaybackStory } from '@/lib/stories/playback';

import { storyComposeDoor, type StoryComposeDeps } from './story-compose-door';

const photo: StoryPlaybackStory = {
  id: 'st-1',
  createdAt: '2026-12-01T10:00:00.000Z',
  media: [{ id: 'm1', fileUrl: 'https://cdn.test/a.jpg', mimeType: 'image/jpeg' }],
};

const recorder = (outcome: 'ready' | 'offline') => {
  const journal: string[] = [];
  const deps: StoryComposeDeps = {
    fetch: async (media) => {
      journal.push(`fetch:${media.id}:${media.fileUrl}`);
      return outcome === 'ready'
        ? { status: 'ready', blob: new Blob(['x'], { type: 'image/jpeg' }), fileName: 'a.jpg' }
        : { status: 'failed', notice: 'media.viewer.offline' };
    },
    seed: (piece) => journal.push(`seed:${piece.name}:${piece.type}`),
    open: () => journal.push('open'),
  };
  return { journal, deps };
};

describe('storyComposeDoor — « Composer » depuis la story d’autrui, la porte du studio de la visionneuse', () => {
  test('une story sans média n’a pas de porte (loi 4)', () => {
    expect(storyComposeDoor({ story: { id: 's', createdAt: '2026-12-01T10:00:00.000Z' }, announce: () => undefined })).toBeUndefined();
    expect(storyComposeDoor({ story: undefined, announce: () => undefined })).toBeUndefined();
  });

  test('le média est rapatrié, amorce le studio, puis le studio s’ouvre', async () => {
    const { journal, deps } = recorder('ready');
    await storyComposeDoor({ story: photo, announce: (key) => journal.push(`announce:${key}`), deps })?.();
    expect(journal).toEqual(['fetch:m1:https://cdn.test/a.jpg', 'seed:a.jpg:image/jpeg', 'open']);
  });

  test('hors ligne, l’échec se dit et le studio ne s’ouvre pas', async () => {
    const { journal, deps } = recorder('offline');
    await storyComposeDoor({ story: photo, announce: (key) => journal.push(`announce:${key}`), deps })?.();
    expect(journal).toEqual(['fetch:m1:https://cdn.test/a.jpg', 'announce:media.viewer.offline']);
  });
});
