import { describe, expect, test } from 'bun:test';

import { settle } from '@/test-support/kernel-bench';

import { fetchPiece } from './save-piece';
import { idleFetch } from './idle-fetch';

const media = { id: 'm1', fileUrl: '/api/v1/attachments/file/a.mp4', mimeType: 'video/mp4', originalName: 'mer.mp4' };
const HEADERS = [{ 'Content-Length': '40' }, {}] as const;

/** Un serveur qui rend un octet toutes les `everyMs`, puis plus rien, connexion ouverte, après `count`. */
const dripping = (count: number, everyMs: number, headers: Record<string, string>, ends: boolean): typeof fetch =>
  (async () =>
    new Response(
      new ReadableStream<Uint8Array>({
        async start(controller) {
          for (let at = 0; at < count; at += 1) {
            await settle(everyMs);
            controller.enqueue(new Uint8Array([at]));
          }
          if (ends) controller.close();
        },
      }),
      { headers },
    )) as unknown as typeof fetch;

const download = (fetchImpl: typeof fetch) => fetchPiece(media, { deps: { fetchImpl, credential: () => ({ kind: 'registered', token: 't' }) } });

describe('un téléchargement figé s’arrête, un téléchargement lent jamais (#25160)', () => {
  for (const headers of HEADERS) {
    const known = 'Content-Length' in headers ? 'taille annoncée' : 'taille inconnue';

    test(`plus aucun octet pendant le délai, ${known} : arrêté, et rien de tronqué ne sort`, async () => {
      const idle = idleFetch(60, dripping(3, 1, headers, false));
      expect((await download(idle.fetchImpl)).status).toBe('failed');
      expect(idle.isStalled()).toBe(true);
    });

    test(`des octets, lentement, bien au-delà du délai, ${known} : entier`, async () => {
      const idle = idleFetch(150, dripping(40, 10, headers, true));
      const got = await download(idle.fetchImpl);
      expect([got.status, got.status === 'ready' && got.blob.size, idle.isStalled()]).toEqual(['ready', 40, false]);
    });
  }

  test('un serveur qui n’ouvre jamais sa réponse', async () => {
    const idle = idleFetch(30, ((_: unknown, init?: RequestInit) => new Promise((_done, fail) => init?.signal?.addEventListener('abort', () => fail(init.signal?.reason)))) as unknown as typeof fetch);
    expect((await download(idle.fetchImpl)).status).toBe('failed');
    expect(idle.isStalled()).toBe(true);
  });

  test('annulé ailleurs : ce n’est pas un téléchargement figé', async () => {
    const stop = new AbortController();
    const idle = idleFetch(5_000, dripping(3, 1, {}, false));
    const going = idle.fetchImpl('/a', { signal: stop.signal });
    stop.abort();
    await going;
    expect(idle.isStalled()).toBe(false);
  });
});
