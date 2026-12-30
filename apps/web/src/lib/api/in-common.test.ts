import { describe, expect, test } from 'bun:test';

import { createHttpTransport } from './http';
import { decodeInCommon, IN_COMMON_LIST_LIMIT, IN_COMMON_MEDIA_LIMIT, inCommonQueryKey, loadInCommon } from './in-common';

/**
 * « EN COMMUN » (#19343) — le client web de `GET /users/:id/in-common` (#19200). Le serveur juge chaque partie
 * par la loi d'accès ; le client ne fait que lire ce qu'il sert, et ne fabrique ni nombre ni liste pour une partie
 * fermée.
 */

const transportOf = (reply: { readonly status: number; readonly body: unknown }, calls: string[]) =>
  createHttpTransport({
    base: 'http://api.test',
    credential: () => null,
    fetchImpl: async (input: RequestInfo | URL) => {
      calls.push(String(input));
      return new Response(JSON.stringify(reply.body), { status: reply.status, headers: { 'content-type': 'application/json' } });
    },
  });

const community = (id: string, extra: Record<string, unknown> = {}) => ({ id, identifier: `mshy_${id}`, name: `Club ${id}`, avatar: null, isPrivate: false, ...extra });

describe('loadInCommon', () => {
  test('la question nomme la personne, les quatre parties et les plafonds', async () => {
    const calls: string[] = [];
    const result = await loadInCommon({
      source: 'gateway',
      transport: transportOf({ status: 200, body: { success: true, data: { parts: {} } } }, calls),
      userId: '64b000000000000000000001',
    });

    expect(result.ok).toBe(true);
    const url = new URL(calls[0] ?? '');
    expect(url.pathname).toBe('/api/v1/users/64b000000000000000000001/in-common');
    expect(url.searchParams.get('parts')).toBe('communities,friends,media,history');
    expect(url.searchParams.get('listLimit')).toBe(String(IN_COMMON_LIST_LIMIT));
    expect(url.searchParams.get('limit')).toBe(String(IN_COMMON_MEDIA_LIMIT));
  });

  test('un refus remonte en échec, jamais en « rien en commun »', async () => {
    const result = await loadInCommon({ source: 'gateway', transport: transportOf({ status: 500, body: { success: false, error: 'x' } }, []), userId: 'u' });
    expect(result.ok).toBe(false);
  });

  test('la clé de cache est portée par la personne, hors de la famille des conversations', () => {
    expect(inCommonQueryKey('u-1')).toEqual(['profile', 'in-common', 'u-1']);
  });
});

describe('decodeInCommon', () => {
  test('une partie ouverte porte son total et ses lignes ; une ligne sans identifiant est écartée', () => {
    const served = decodeInCommon({
      parts: {
        communities: { state: 'open', circle: 'COMMUNITY', total: 3, items: [community('a', { memberCount: 12 }), { id: '' }, community('b')] },
      },
    });
    expect(served.communities).toEqual({
      state: 'open',
      total: 3,
      items: [
        { id: 'a', identifier: 'mshy_a', name: 'Club a', avatar: null, isPrivate: false, memberCount: 12 },
        { id: 'b', identifier: 'mshy_b', name: 'Club b', avatar: null, isPrivate: false, memberCount: null },
      ],
    });
  });

  test('une partie fermée ne garde que son cercle — aucun nombre ni nom, même si la charge en portait', () => {
    const served = decodeInCommon({ parts: { friends: { state: 'locked', circle: 'FRIEND', total: 9, items: [{ id: 'x', username: 'x' }] } } });
    expect(served.friends).toEqual({ state: 'locked', circle: 'FRIEND' });
  });

  test('« Notre histoire » ouverte : ses étapes datées ; une étape inconnue ou sans date est écartée (#20538)', () => {
    const at = '2026-03-06T10:00:00.000Z';
    const served = decodeInCommon({
      parts: {
        history: {
          state: 'open',
          circle: 'ACQUAINTANCE',
          items: [{ kind: 'first-message', at }, { kind: 'level', level: 'FRIEND', at }, { kind: 'level', level: 'EMPEROR', at }, { kind: 'messages-milestone', count: 1000, at }, { kind: 'first-message', at: 'hier' }, { kind: 'wedding', at }],
        },
      },
    });
    expect(served.history).toEqual([
      { kind: 'first-message', at: Date.parse(at) },
      { kind: 'level', level: 'FRIEND', at: Date.parse(at) },
      { kind: 'messages-milestone', count: 1000, at: Date.parse(at) },
    ]);
  });

  test('la suite des médias se reprend au curseur servi, jamais quand il n’y a plus rien (#20539)', () => {
    const media = (pagination: unknown) => decodeInCommon({ parts: { media: { state: 'open', circle: 'ACQUAINTANCE', counts: { image: 20 }, items: [], pagination } } }).mediaCursor;
    expect(media({ limit: 12, hasMore: true, nextCursor: 'm12' })).toBe('m12');
    expect(media({ limit: 12, hasMore: false, nextCursor: 'm12' })).toBeUndefined();
    expect(media(undefined)).toBeUndefined();
  });

  test('« Notre histoire » fermée ne laisse aucune trace', () => {
    expect('history' in decodeInCommon({ parts: { history: { state: 'locked', circle: 'ACQUAINTANCE', items: [{ kind: 'first-message', at: '2026-03-06T10:00:00.000Z' }] } } })).toBe(false);
  });

  test('une partie absente (ancien serveur, drapeau éteint) vaut « non servie »', () => {
    expect(decodeInCommon({ parts: {} })).toEqual({ communities: null, friends: null, media: null });
    expect(decodeInCommon(null)).toEqual({ communities: null, friends: null, media: null });
    expect(decodeInCommon({ parts: { communities: { state: 'weird' } } }).communities).toBeNull();
  });

  test('les médias se comptent par leurs compteurs servis ; seules les images et vidéos à vignette lisible restent', () => {
    const served = decodeInCommon({
      parts: {
        media: {
          state: 'open',
          circle: 'ACQUAINTANCE',
          counts: { image: 4, video: 1, audio: 2 },
          items: [
            { id: 'm1', kind: 'image', conversationId: 'c1', fileUrl: '/f/1.jpg', thumbnailUrl: '/t/1.jpg', originalName: 'plage.jpg' },
            { id: 'm2', kind: 'audio', conversationId: 'c1', fileUrl: '/f/2.m4a', originalName: 'note.m4a' },
            { id: 'm3', kind: 'video', conversationId: 'c2', fileUrl: '/f/3.mp4', thumbnailUrl: null, originalName: 'clip.mp4' },
            { id: '', kind: 'image', conversationId: 'c1', fileUrl: '/f/4.jpg' },
          ],
        },
      },
    });
    expect(served.media).toEqual({
      state: 'open',
      total: 7,
      items: [
        { id: 'm1', kind: 'image', conversationId: 'c1', src: '/t/1.jpg', name: 'plage.jpg' },
        { id: 'm3', kind: 'video', conversationId: 'c2', src: null, name: 'clip.mp4' },
      ],
    });
  });
});
