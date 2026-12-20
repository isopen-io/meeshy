import { describe, expect, test } from 'bun:test';

import { createHttpTransport } from './http';

/**
 * #25141 — UN CORPS MULTIPART QUI DEMANDE SA PROGRESSION PART PAR LA VOIE
 * D'ENVOI MESURÉ ; tout autre appel reste sur `fetch`, inchangé.
 */
const form = (): FormData => {
  const data = new FormData();
  data.append('file', new Blob(['abc']), 'a.txt');
  return data;
};

const okResponse = () => new Response(JSON.stringify({ success: true, data: { ok: 1 } }), { status: 200 });

describe('createHttpTransport — onUploadProgress', () => {
  test('un FormData avec onUploadProgress passe par la voie mesurée, et ses octets remontent', async () => {
    const seen: Array<[number, number]> = [];
    let fetched = 0;
    const transport = createHttpTransport({
      base: 'https://gate',
      fetchImpl: (async () => {
        fetched += 1;
        return okResponse();
      }) as unknown as typeof fetch,
      uploadFetchImpl: async (url, init, options) => {
        expect(url).toBe('https://gate/up');
        expect(init.body).toBeInstanceOf(FormData);
        options.onUploadProgress(10, 100);
        options.onUploadProgress(100, 100);
        return okResponse();
      },
      timeoutMs: 0,
    });
    const result = await transport.request<{ ok: number }>({ method: 'POST', path: '/up', body: form(), onUploadProgress: (sent, total) => seen.push([sent, total]) });
    expect(result.ok).toBe(true);
    expect(seen).toEqual([[10, 100], [100, 100]]);
    expect(fetched).toBe(0);
  });

  test('sans onUploadProgress, le multipart reste sur fetch', async () => {
    let viaXhr = 0;
    const transport = createHttpTransport({
      base: '',
      fetchImpl: (async () => okResponse()) as unknown as typeof fetch,
      uploadFetchImpl: async () => {
        viaXhr += 1;
        return okResponse();
      },
      timeoutMs: 0,
    });
    await transport.request({ method: 'POST', path: '/up', body: form() });
    expect(viaXhr).toBe(0);
  });

  test('le signal de l\'appelant annule la voie mesurée : échec ABORTED, jamais une exception', async () => {
    const controller = new AbortController();
    const transport = createHttpTransport({
      base: '',
      uploadFetchImpl: (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new DOMException('x', 'AbortError')));
        }),
      timeoutMs: 0,
    });
    const pending = transport.request({ method: 'POST', path: '/up', body: form(), signal: controller.signal, onUploadProgress: () => undefined });
    controller.abort();
    const result = await pending;
    expect(result).toMatchObject({ ok: false, status: 0, code: 'ABORTED' });
  });
});
