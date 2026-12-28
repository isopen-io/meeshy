import { InfiniteQueryObserver, QueryClient, QueryObserver } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { cachedCardSeed, updateCardPost } from './card-caches';
import { FEED_QUERY_KEY } from './feed';
import type { HttpRequest, HttpTransport } from './http';
import { applyPostUpdated } from './feed-realtime';
import { commentsInfiniteOptions, flattenCommentPages, type CommentInfiniteData } from './publication-comments';
import { postQueryOptions } from './publication-detail';
import { COMMENTS_STALE_MS, commentsSeedOf, commentsStaleTime } from './publication-freshness';
import { REOPENED_POST_MS, reopenedPostStaleTime } from './publication-reads';
import { acquirePublicationRoom, bindPublicationRoomTransport, type PublicationRoomBinding } from './publication-rooms';
import { LIVE_NET_MS, installReturnAuthority } from './return-rereads';
import { sessionStore } from './session';

/**
 * **ROUVRIR UNE PUBLICATION** (#26655, `web-fil-09` et `26655-p4`) — la carte d'une liste se relit toujours ; ce que
 * la publication vient de dire par ses propres routes, non.
 */
const NOW = Date.parse('2026-12-28T10:00:00Z');
const CARD = { id: 'p1', type: 'POST', createdAt: '2026-12-28T09:00:00Z', content: 'carte' };
const comment = (id: string, minute: number) => ({ id, content: id, createdAt: `2026-12-28T09:0${minute}:00Z`, author: { id: 'u2' } });

const closings: (() => void)[] = [];
let binding: PublicationRoomBinding;
beforeEach(() => {
  binding = bindPublicationRoomTransport({ join: () => undefined, leave: () => undefined });
});
afterEach(() => {
  closings.splice(0).forEach((close) => close());
  binding.detach();
  sessionStore.setState({ session: signedOut });
});

const signedOut = sessionStore.getState().session;
const signIn = (id: string, systemLanguage: string): void =>
  sessionStore.setState({ session: { status: 'authenticated', user: { id, systemLanguage } } as never });

function reader() {
  const clock = { at: NOW };
  const now = () => clock.at;
  const socket = { live: true, span: {} };
  const answer: { extra: Record<string, unknown>; during?: () => void } = { extra: {} };
  const asked: string[] = [];
  const transport = {
    request: async ({ path }: HttpRequest) => {
      asked.push(path.split('?')[0]?.replace('/api/v1', '') ?? '');
      answer.during?.();
      return path.includes('/comments')
        ? { ok: true, data: [comment('c4', 4), comment('c3', 3), comment('c2', 2), comment('c1', 1)], pagination: { limit: 20, hasMore: false, nextCursor: null } }
        : { ok: true, data: { ...CARD, content: 'fiche', ...answer.extra } };
    },
  } as unknown as HttpTransport;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity, staleTime: 30_000 } } });
  closings.push(installReturnAuthority({ queryClient: client, holds: () => socket.live, span: () => socket.span, rereads: () => undefined }), () => client.clear());
  client.setQueryData(FEED_QUERY_KEY, {
    pages: [{ posts: [{ ...CARD, comments: [comment('c1', 1), comment('c3', 3)] }], pagination: { limit: 20, hasMore: false, nextCursor: null } }],
    pageParams: [undefined],
  });
  const deps = { source: 'gateway' as const, transport, postId: 'p1' };
  const settled = () => new Promise((resolve) => setTimeout(resolve, 2));
  const openPost = async (options: { readonly always?: boolean } = {}) => {
    const observer = new QueryObserver(client, {
      ...postQueryOptions(deps, now),
      ...cachedCardSeed(client, 'p1'),
      staleTime: options.always === true ? 0 : reopenedPostStaleTime(client, now),
    } as never);
    const first = (observer.getCurrentResult().data as { content?: string } | undefined)?.content;
    const close = observer.subscribe(() => undefined);
    await settled();
    close();
    return first;
  };
  const openComments = (options: { readonly enabled?: boolean } = {}) => {
    const observer = new InfiniteQueryObserver(client, { ...commentsInfiniteOptions(deps, now), ...commentsSeedOf(client, 'p1'), staleTime: commentsStaleTime(client, 'p1', now), ...options } as never);
    const shown = () => flattenCommentPages(observer.getCurrentResult().data as CommentInfiniteData | undefined).map(({ id }) => id);
    const first = shown();
    return { first, shown, close: observer.subscribe(() => undefined), settled };
  };
  const visitComments = async () => {
    const seen = openComments();
    await settled();
    seen.close();
    return seen;
  };
  return { clock, socket, answer, asked, client, openPost, openComments, visitComments };
}

describe('la fiche d’une publication', () => {
  test('amorcée par une carte, elle se peint avec elle et se relit toujours', async () => {
    const o = reader();
    expect(await o.openPost()).toBe('carte');
    expect(o.asked).toEqual(['/posts/p1']);
  });

  test('rouverte dans les cinq minutes, socket connecté sans coupure : aucune lecture ; au-delà, une', async () => {
    const o = reader();
    await o.openPost();
    o.clock.at = NOW + 5 * 60_000 - 1;
    expect(await o.openPost()).toBe('fiche');
    expect(o.asked).toHaveLength(1);
    o.clock.at = NOW + 5 * 60_000;
    await o.openPost();
    expect(o.asked).toHaveLength(2);
  });

  const updated = { post: { ...CARD, content: 'corrigée' } };
  const cancels: readonly (readonly [string, (o: ReturnType<typeof reader>) => void])[] = [
    ['une coupure suivie d’un retour', (o) => void (o.socket.span = {})],
    ['une modification reçue en direct', (o) => applyPostUpdated(o.client, updated)],
    ['un changement de langues', () => signIn('u1', 'es')],
    ['un changement de compte', () => signIn('u2', 'fr')],
  ];
  for (const [why, happens] of cancels) {
    test(`${why} depuis la lecture : relue, puis tenue de nouveau`, async () => {
      signIn('u1', 'fr');
      const o = reader();
      await o.openPost();
      happens(o);
      await o.openPost();
      expect(o.asked).toHaveLength(2);
      await o.openPost();
      expect(o.asked).toHaveLength(2);
    });

    test(`${why} pendant la lecture : cette lecture ne dispense pas de la suivante`, async () => {
      signIn('u1', 'fr');
      const o = reader();
      o.answer.during = () => happens(o);
      await o.openPost();
      delete o.answer.during;
      await o.openPost();
      expect(o.asked).toHaveLength(2);
    });
  }

  for (const extra of [
    { referenceAccess: 'granted' },
    { copiesEphemeralSource: true },
    { expiresAt: '2026-12-28T20:00:00Z' },
    { media: [{ id: 'm1', fileUrl: '/m1', isViewOnce: true }] },
    { repostOf: { id: 'p0', expiresAt: '2026-12-28T20:00:00Z' } },
  ]) {
    test(`protégée ou éphémère (${JSON.stringify(extra)}) : relue à chaque ouverture`, async () => {
      const o = reader();
      o.answer.extra = extra;
      await o.openPost();
      await o.openPost();
      expect(o.asked).toHaveLength(2);
    });
  }

  test('le verdict de référence ordinaire ne protège rien', async () => {
    const o = reader();
    o.answer.extra = { referenceAccess: 'none', expiresAt: null };
    await o.openPost();
    await o.openPost();
    expect(o.asked).toHaveLength(1);
  });

  test('un cœur posé sur la carte ne rajeunit pas la lecture', async () => {
    const o = reader();
    await o.openPost();
    o.clock.at = NOW + REOPENED_POST_MS;
    updateCardPost(o.client, 'p1', (post) => ({ ...post, isLikedByMe: true }));
    await o.openPost();
    expect(o.asked).toHaveLength(2);
  });

  test('socket coupé, publication périmée ou écran de modification : relue', async () => {
    const o = reader();
    await o.openPost();
    await o.openPost({ always: true });
    expect(o.asked).toHaveLength(2);
    o.socket.live = false;
    await o.openPost();
    expect(o.asked).toHaveLength(3);
    o.socket.live = true;
    await o.client.invalidateQueries({ queryKey: ['posts', 'p1'] });
    await o.openPost();
    expect(o.asked).toHaveLength(4);
  });
});

describe('le fil de commentaires', () => {
  test('les commentaires de la carte le peignent tout de suite, et il se lit derrière eux', async () => {
    const o = reader();
    const seen = o.openComments();
    closings.push(seen.close);
    expect(seen.first).toEqual(['c3', 'c1']);
    await seen.settled();
    expect(o.asked).toEqual(['/posts/p1/comments']);
    expect(seen.shown()).toEqual(['c4', 'c3', 'c2', 'c1']);
  });

  test('un commentaire arrivé sur l’amorce avant l’ouverture ne la fait pas passer pour une lecture', async () => {
    const o = reader();
    o.openComments({ enabled: false }).close();
    o.client.setQueryData<CommentInfiniteData>(['posts', 'p1', 'comments'], (data) => data);
    await o.visitComments();
    expect(o.asked).toHaveLength(1);
  });

  test('salle tenue depuis la lecture : rouvert deux minutes plus tard, aucune lecture ; passé le filet, une', async () => {
    const o = reader();
    closings.push(acquirePublicationRoom('p1'));
    await o.visitComments();
    o.clock.at += 2 * 60_000;
    await o.visitComments();
    expect(o.asked).toHaveLength(1);
    o.clock.at = NOW + LIVE_NET_MS;
    await o.visitComments();
    expect(o.asked).toHaveLength(2);
  });

  const gaps: readonly (readonly [string, (o: ReturnType<typeof reader>, leave: () => void) => void])[] = [
    ['la salle a été quittée puis reprise', (_o, leave) => (leave(), void closings.push(acquirePublicationRoom('p1')))],
    ['la salle a été quittée', (_o, leave) => leave()],
    ['la connexion est revenue après une coupure', () => binding.rejoin()],
    ['la connexion est coupée', (o) => void (o.socket.live = false)],
  ];
  for (const [why, interrupt] of gaps) {
    test(`${why} : relu passé trente secondes, pas avant`, async () => {
      const o = reader();
      const leave = acquirePublicationRoom('p1');
      closings.push(leave);
      await o.visitComments();
      interrupt(o, leave);
      o.clock.at += COMMENTS_STALE_MS - 1;
      await o.visitComments();
      expect(o.asked).toHaveLength(1);
      o.clock.at += 1;
      await o.visitComments();
      expect(o.asked).toHaveLength(2);
    });
  }
});
