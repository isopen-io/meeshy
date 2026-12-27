import { describe, expect, test } from 'bun:test';

import { createHttpTransport } from './http';
import { outcomeOf } from './outcome';

/**
 * LE PROXY N'EST PAS LA PASSERELLE (#26629) — pendant qu'elle redémarre, Traefik
 * répond lui-même `404 page not found`. Lu comme un refus de Meeshy, ce 404
 * abandonnait l'écriture en attente ; c'est une absence, et le rejeu aboutit.
 */

const answering = (body: string | null, status: number) =>
  createHttpTransport({
    base: '',
    fetchImpl: (async () => new Response(body, { status })) as unknown as typeof fetch,
    timeoutMs: 0,
    credential: () => ({ kind: 'registered', token: 'jwt' }),
    identity: () => 'u:a',
    onUnauthorized: () => undefined,
  }).request({ method: 'PATCH', path: '/api/v1/me/preferences/application', body: { theme: 'light' } });

describe('un 404 dit qui a répondu', () => {
  for (const [who, body] of [['le texte du proxy', '404 page not found\n'], ['un corps vide', null], ['une page HTML', '<html>404</html>']] as const) {
    test(`${who} ⇒ passerelle absente, l'écriture se rejoue`, async () => {
      const result = await answering(body, 404);

      expect(result.ok).toBe(false);
      expect(result.status).toBe(503);
      expect(outcomeOf(result)).toBe('transient');
    });
  }

  for (const [who, body] of [
    ['un refus de la passerelle', { success: false, error: 'Message non trouvé', code: 'MESSAGE_NOT_FOUND' }],
    ['une route inconnue de la passerelle', { message: 'Route PATCH:/x not found', error: 'Not Found', statusCode: 404 }],
  ] as const) {
    test(`${who} ⇒ 404 définitif`, async () => {
      const result = await answering(JSON.stringify(body), 404);

      expect(result.status).toBe(404);
      expect(outcomeOf(result)).toBe('permanent');
    });
  }

  test('un autre refus sans enveloppe garde son statut : le proxy qui juge un corps trop lourd le rejugera', async () => {
    const result = await answering('Request Entity Too Large', 413);

    expect(result.status).toBe(413);
    expect(outcomeOf(result)).toBe('permanent');
  });
});
