import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createElement } from 'react';

import { apiDeps } from './deps';
import type { HttpRequest, HttpTransport } from './http';
import { appQueryClient } from './query-client';
import { markStoryViewedAction } from './query-stories';
import { sessionStore } from './session';
import { STORY_TRAY_QUERY_KEY } from './stories';
import { storyViewedStore } from './story-viewed-store';

import { readingTelemetry, useFlushReadingOnLeave } from '@/lib/view/reading-telemetry';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

/**
 * **REGARDER UNE STORY N'ENVOIE PLUS SA PROPRE REQUÊTE** (#26654) — l'anneau s'éteint sur place, la vue voyage avec les
 * événements de la séance, et le plateau n'est relu qu'une fois la vue écrite.
 */

const deps = apiDeps as { source: typeof apiDeps.source; transport: HttpTransport };
const original = { source: deps.source, request: deps.transport.request };
const session = sessionStore.getState();
const viewed = storyViewedStore.getState();
const posts: { readonly events: readonly { readonly type: string; readonly postId?: string }[] }[] = [];

beforeAll(() => {
  sessionStore.setState({ session: { status: 'authenticated', token: 't', user: { id: 'u1', username: 'ada' } } } as never);
  deps.source = 'gateway';
  (deps.transport as { request: unknown }).request = async (request: HttpRequest) => {
    if (Array.isArray((request.body as { events?: unknown } | undefined)?.events)) posts.push(request.body as never);
    return { ok: true, data: { recorded: 1, rejected: 0, accepts: ['view', 'impression', 'open', 'dwell', 'interaction'] } };
  };
});

afterAll(() => {
  deps.source = original.source;
  (deps.transport as { request: unknown }).request = original.request;
  sessionStore.setState(session, true);
  storyViewedStore.setState(viewed, true);
  appQueryClient.clear();
});

const watch = (storyId: string): void => {
  markStoryViewedAction(storyId);
  readingTelemetry.record({ type: 'impression', postId: storyId, source: 'story', surface: 'story' });
  readingTelemetry.record({ type: 'view', postId: storyId, surface: 'story' });
};

/** La file est celle de l'onglet : ce qu'un autre témoin y a laissé part avant que celui-ci compte. */
const drained = async (): Promise<void> => {
  readingTelemetry.flushNow();
  await new Promise((resolve) => setTimeout(resolve, 5));
  posts.length = 0;
};

describe('une story regardée', () => {
  test('l’anneau s’éteint sans attendre le réseau, et le plateau se relit une fois la vue écrite', async () => {
    await drained();
    appQueryClient.setQueryData(STORY_TRAY_QUERY_KEY, []);
    watch('s1');
    expect(storyViewedStore.getState().ids.has('s1')).toBe(true);
    expect(posts).toHaveLength(0);
    expect(appQueryClient.getQueryState(STORY_TRAY_QUERY_KEY)?.isInvalidated).toBe(false);

    readingTelemetry.flushNow();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(posts.flatMap(({ events }) => events.map(({ type }) => type))).toEqual(['impression', 'view']);
    expect(posts).toHaveLength(1);
    expect(appQueryClient.getQueryState(STORY_TRAY_QUERY_KEY)?.isInvalidated).toBe(true);
  });

  test('trois stories passées d’affilée : une requête, pas trois', async () => {
    await drained();
    watch('s2');
    watch('s3');
    watch('s4');
    await new Promise((resolve) => setTimeout(resolve, 1_200));
    expect(posts).toHaveLength(0);
    readingTelemetry.flushNow();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(posts).toHaveLength(1);
    expect(posts[0]?.events.filter(({ type }) => type === 'view').map(({ postId }) => postId)).toEqual(['s2', 's3', 's4']);
  });

  test('fermer le lecteur envoie ses vues aussitôt, puis le plateau se relit', async () => {
    const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
    ensureHappyDomRegistered({ url: 'http://localhost/' });
    globals.IS_REACT_ACT_ENVIRONMENT = true;
    const mounter = createActMounter();
    try {
      await drained();
      appQueryClient.setQueryData(STORY_TRAY_QUERY_KEY, []);
      await mounter.mount(createElement(() => (useFlushReadingOnLeave(), null)));
      watch('s5');
      expect(posts).toHaveLength(0);
      mounter.unmountAll();
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(posts).toHaveLength(1);
      expect(appQueryClient.getQueryState(STORY_TRAY_QUERY_KEY)?.isInvalidated).toBe(true);
    } finally {
      delete globals.IS_REACT_ACT_ENVIRONMENT;
      await releaseHappyDomIfRegistered();
    }
  });
});
