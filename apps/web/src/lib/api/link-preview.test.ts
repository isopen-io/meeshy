import { describe, expect, test } from 'bun:test';

import type { ApiResult, HttpRequest, HttpTransport } from './http';
import { loadLinkPreview } from './link-preview';

const portOf = (answer: unknown) => {
  const asked: HttpRequest[] = [];
  const transport = {
    request: async (request: HttpRequest) => {
      asked.push(request);
      return answer as ApiResult<never>;
    },
  } as unknown as HttpTransport;
  return { asked, deps: { source: 'gateway' as const, transport } };
};

const served = { title: 'Un article', description: null, siteName: 'Exemple', image: { data: 'AAAA', width: 1200, height: 630 } };

describe('loadLinkPreview (#25968)', () => {
  test('l’adresse part encodée, l’aperçu revient tel que servi', async () => {
    const { asked, deps } = portOf({ ok: true, data: served });
    expect(await loadLinkPreview(deps, 'https://example.org/a?b=1&c=é')).toEqual(served);
    expect(asked).toEqual([{ method: 'GET', path: '/api/v1/link-preview?url=https%3A%2F%2Fexample.org%2Fa%3Fb%3D1%26c%3D%C3%A9' }]);
  });

  test('rien de lisible, un refus ou une forme inattendue : aucun aperçu, jamais une erreur', async () => {
    for (const answer of [{ ok: true, data: null }, { ok: false, status: 429 }, { ok: true, data: { title: 12 } }, { ok: true, data: { ...served, image: 'https://example.org/a.jpg' } }]) {
      expect(await loadLinkPreview(portOf(answer).deps, 'https://example.org')).toBeNull();
    }
  });
});
