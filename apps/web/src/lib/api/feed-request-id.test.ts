import { describe, expect, test } from 'bun:test';

import { loadFeedPage } from './feed';
import { createHttpTransport } from './http';

/**
 * **UNE IMPRESSION SE RATTACHE À LA LECTURE QUI L'A SERVIE** (#26655, contrat C14) — un fil inchangé rend 304 : le
 * navigateur rejoue le corps gardé, donc l'ancien `meta.feedRequestId`, sous les en-têtes NEUFS de la réponse.
 */
const page = async (headers: Record<string, string>, meta?: Record<string, unknown>) => {
  const body = { success: true, data: [{ id: 'p1', type: 'POST', createdAt: '2026-12-27T00:00:00Z' }], ...(meta === undefined ? {} : { meta }) };
  const transport = createHttpTransport({ base: '', fetchImpl: (async () => new Response(JSON.stringify(body), { status: 200, headers })) as unknown as typeof fetch });
  const result = await loadFeedPage({ source: 'gateway', transport });
  return result.ok ? result.data.posts[0]?.servedListing?.feedRequestId : undefined;
};

describe('le fil servi se nomme par son en-tête', () => {
  test('l’en-tête l’emporte sur le corps rejoué', async () => {
    expect(await page({ 'X-Feed-Request-Id': 'fr_neuf' }, { feedRequestId: 'fr_ancien' })).toBe('fr_neuf');
  });

  test('sans en-tête, une passerelle plus ancienne : le corps', async () => {
    expect(await page({}, { feedRequestId: 'fr_corps' })).toBe('fr_corps');
  });

  test('ni l’un ni l’autre : rien n’est inventé', async () => {
    expect(await page({})).toBeUndefined();
  });
});
