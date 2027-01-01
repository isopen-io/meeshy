import { describe, expect, test } from 'bun:test';

import { REEL_SCENE_LOOP, REEL_STUDIO } from '@/lib/api/fixtures-reels';
import { resolveFeedCardModel } from '@/lib/feed/card-model';

import type { PublicationImageRequest } from '@/lib/export/publication-image-store';

import { reelImager } from './reel-imager';

const NOW = new Date('2026-09-14T09:00:00.000Z');

const spy = (): { readonly open: (request: PublicationImageRequest) => void; readonly opened: PublicationImageRequest[] } => {
  const opened: PublicationImageRequest[] = [];
  return { opened, open: (request) => void opened.push(request) };
};

/** Une fabrique de contexte audio comptée, dont chaque instance dit si elle a été fermée (#16436). */
const audioFactory = () => {
  const instances: { closed: boolean; close: () => Promise<void> }[] = [];
  let calls = 0;
  const make = (): AudioContext => {
    calls += 1;
    const instance = {
      closed: false,
      close: async () => {
        instance.closed = true;
      },
    };
    instances.push(instance);
    return instance as unknown as AudioContext;
  };
  return { make, instances, calls: () => calls };
};

describe('reelImager — la baguette du réel ouvre l’atelier de carte (#16333, #16393)', () => {
  test('un réel à scène y arrive avec sa scène à rendre, sous sa clé de publication', async () => {
    const { open, opened } = spy();
    const model = resolveFeedCardModel(REEL_SCENE_LOOP, { preferredLanguages: ['fr'], now: NOW });
    await reelImager(open)(model);
    expect(opened.map((request) => request.key)).toEqual([`post:${model.id}`]);
    expect(opened[0]?.scene).not.toBeNull();
  });

  test('un réel SIMPLE (sa vidéo, sans scène) s’image aussi, sa vidéo en média (#16166)', async () => {
    const { open, opened } = spy();
    const model = resolveFeedCardModel(REEL_STUDIO, { preferredLanguages: ['fr'], now: NOW });
    await reelImager(open)(model);
    expect(opened.map((request) => request.key)).toEqual([`post:${model.id}`]);
    expect(opened[0]?.scene).toBeNull();
    expect(opened[0]?.subject.media.map((item) => item.card.kind)).toContain('video');
  });

  test('un réel protégé ne s’image pas', async () => {
    const { open, opened } = spy();
    const model = resolveFeedCardModel(REEL_STUDIO, { preferredLanguages: ['fr'], now: NOW });
    await reelImager(open)({ ...model, protection: { isViewOnce: true } });
    expect(opened).toEqual([]);
  });
});

describe('reelImager — le contexte audio naît dans le geste, avant l’import dynamique (#16436)', () => {
  test('un réel à scène : la fabrique est appelée avant l’await, et la demande porte le contexte', async () => {
    const { open, opened } = spy();
    const factory = audioFactory();
    const model = resolveFeedCardModel(REEL_SCENE_LOOP, { preferredLanguages: ['fr'], now: NOW });
    const pending = reelImager(open, undefined, factory.make)(model);
    expect(factory.calls()).toBe(1);
    await pending;
    expect(opened).toHaveLength(1);
    expect(opened[0]?.scene).not.toBeNull();
    expect(opened[0]?.audioContext).toBe(factory.instances[0]);
    expect(factory.instances[0]?.closed).toBe(false);
  });

  test('un réel simple (scene: null) : le contexte spéculatif est fermé, la demande n’en porte pas', async () => {
    const { open, opened } = spy();
    const factory = audioFactory();
    const model = resolveFeedCardModel(REEL_STUDIO, { preferredLanguages: ['fr'], now: NOW });
    const pending = reelImager(open, undefined, factory.make)(model);
    expect(factory.calls()).toBe(1);
    await pending;
    expect(opened).toHaveLength(1);
    expect(opened[0]?.scene).toBeNull();
    expect(opened[0]?.audioContext).toBeUndefined();
    expect(factory.instances[0]?.closed).toBe(true);
  });

  test('un réel protégé : aucun ouverture, et le contexte spéculatif est fermé', async () => {
    const { open, opened } = spy();
    const factory = audioFactory();
    const model = resolveFeedCardModel(REEL_STUDIO, { preferredLanguages: ['fr'], now: NOW });
    await reelImager(open, undefined, factory.make)({ ...model, protection: { isViewOnce: true } });
    expect(opened).toEqual([]);
    expect(factory.instances[0]?.closed).toBe(true);
  });

  test('sans Web Audio (fabrique en null), le réel à scène s’image quand même, sans contexte', async () => {
    const { open, opened } = spy();
    let calls = 0;
    const model = resolveFeedCardModel(REEL_SCENE_LOOP, { preferredLanguages: ['fr'], now: NOW });
    await reelImager(open, undefined, () => {
      calls += 1;
      return null;
    })(model);
    expect(calls).toBe(1);
    expect(opened).toHaveLength(1);
    expect(opened[0]?.scene).not.toBeNull();
    expect(opened[0]?.audioContext ?? null).toBeNull();
  });
});
