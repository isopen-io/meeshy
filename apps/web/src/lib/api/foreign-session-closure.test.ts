import { describe, expect, test } from 'bun:test';

import { closeForeignSession } from './foreign-session-closure';
import { createHttpTransport, type UnauthorizedRefusal } from './http';

/**
 * FERMER LA SESSION D'UN AUTRE COMPTE NE TOUCHE JAMAIS LA SESSION ACTIVE
 * (#21245, revue de sécurité). Une session évincée ou quittée sans « rester
 * connecté » se ferme avec SES jetons : son 401 dit seulement qu'elle
 * n'existe plus, il ne déconnecte pas le compte ouvert, et la requête ne
 * porte rien de lui.
 */

const FOREIGN = { token: 'jwt-evince', sessionToken: 'sess-evince', expiresAt: Date.UTC(2027, 0, 1) };

function gatewayAnswering(status: number, body: unknown) {
  const seen: Array<Record<string, string>> = [];
  const refusals: UnauthorizedRefusal[] = [];
  const transport = createHttpTransport({
    base: 'https://gate.meeshy.me',
    credential: () => ({ kind: 'registered', token: 'jwt-actif' }),
    identity: () => 'u-actif',
    onUnauthorized: (refusal) => refusals.push(refusal),
    timeoutMs: 0,
    fetchImpl: (async (_url: string | URL | Request, init?: RequestInit) => {
      seen.push({ ...(init?.headers as Record<string, string>) });
      return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch,
  });
  return { transport, seen, refusals };
}

describe('la fermeture d’une session étrangère', () => {
  test('un 401 laisse la session active intacte : aucun refus remonté', async () => {
    const gateway = gatewayAnswering(401, { success: false, error: 'Unauthorized' });

    const outcome = await closeForeignSession(gateway.transport, FOREIGN);

    expect(outcome).toEqual({ ok: false, status: 401 });
    expect(gateway.refusals).toEqual([]);
  });

  test('ne présente que les jetons de la session fermée, jamais ceux du compte actif', async () => {
    const gateway = gatewayAnswering(200, { success: true, data: { message: 'ok' } });

    const outcome = await closeForeignSession(gateway.transport, FOREIGN);

    expect(outcome).toEqual({ ok: true, status: 200 });
    expect(gateway.seen[0]?.Authorization).toBe('Bearer jwt-evince');
    expect(gateway.seen[0]?.['X-Session-Token']).toBe('sess-evince');
    expect(JSON.stringify(gateway.seen)).not.toContain('jwt-actif');
  });

  test('une panne réseau est un échec à rejouer', async () => {
    const transport = createHttpTransport({
      base: 'https://gate.meeshy.me',
      credential: () => ({ kind: 'registered', token: 'jwt-actif' }),
      timeoutMs: 0,
      fetchImpl: (async () => {
        throw new TypeError('Failed to fetch');
      }) as unknown as typeof fetch,
    });

    expect(await closeForeignSession(transport, FOREIGN)).toEqual({ ok: false, status: 0 });
  });
});
