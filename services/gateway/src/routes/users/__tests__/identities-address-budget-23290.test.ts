/**
 * #23290 — des comptes multiples depuis une même adresse ne balayent plus les
 * identités plus vite que la fiche.
 *
 * Mesuré : `GET /users/identities` n'exige qu'un compte authentifié, pas une
 * adresse prouvée (`preValidation: [fastify.authenticate]`, aucune garde de
 * `middleware/verification-gates.ts`). L'inscription laisse 3 comptes toutes
 * les 5 minutes par adresse : jusqu'à 864 budgets par jour. Un second budget
 * d'identifiants distincts PAR ADRESSE les borne ensemble, en fail-closed comme
 * le premier ; une IPv6 se compte sur son /64 (un abonné en reçoit un entier).
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import Fastify from 'fastify';

import { getUserIdentities } from '../identities';
import { IDENTITY_LOOKUP_BUDGET, addressBucket } from '../../../utils/identity-lookup-budget';

const app = async () => {
  const fastify = Fastify({ logger: false });
  fastify.decorate('prisma', { user: { findMany: jest.fn(async () => [] as Record<string, unknown>[]) } } as never);
  fastify.decorate('redis', undefined as never);
  fastify.decorateRequest('viewerId', '');
  fastify.decorate('authenticate', async (request: { headers: Record<string, unknown>; authContext?: unknown }) => {
    request.authContext = { isAuthenticated: true, isAnonymous: false, registeredUser: { id: String(request.headers['x-viewer']) }, type: 'user' };
  });
  await getUserIdentities(fastify as never);
  await fastify.ready();
  return fastify;
};

const idAt = (n: number) => n.toString(16).padStart(24, '0');
const accountAt = (n: number) => `64c${n.toString(16).padStart(21, '0')}`;

const ask = (fastify: Awaited<ReturnType<typeof app>>, from: number, size: number, who: string, remoteAddress: string) =>
  fastify.inject({
    method: 'GET',
    url: `/users/identities?ids=${Array.from({ length: size }, (_, i) => idAt(from + i)).join(',')}`,
    headers: { 'x-viewer': who },
    remoteAddress,
  });

/** Dépense le budget d'adresse avec autant de comptes qu'il en faut, chacun sous son propre budget. */
const drainAddress = async (fastify: Awaited<ReturnType<typeof app>>, remoteAddress: string) => {
  const perAccount = IDENTITY_LOOKUP_BUDGET.distinctPerDay;
  const accounts = IDENTITY_LOOKUP_BUDGET.distinctPerAddressPerDay / perAccount;
  for (let account = 0; account < accounts; account += 1) {
    for (let offset = 0; offset < perAccount; offset += 100) {
      const res = await ask(fastify, 1 + account * perAccount + offset, 100, accountAt(account), remoteAddress);
      expect(res.statusCode).toBe(200);
    }
  }
};

describe('GET /users/identities — le budget par adresse (#23290)', () => {
  it('dimension : plusieurs budgets de compte, très loin de 864', () => {
    expect(IDENTITY_LOOKUP_BUDGET.distinctPerAddressPerDay % IDENTITY_LOOKUP_BUDGET.distinctPerDay).toBe(0);
    expect(IDENTITY_LOOKUP_BUDGET.distinctPerAddressPerDay).toBeGreaterThanOrEqual(4 * IDENTITY_LOOKUP_BUDGET.distinctPerDay);
    expect(IDENTITY_LOOKUP_BUDGET.distinctPerAddressPerDay).toBeLessThanOrEqual(10 * IDENTITY_LOOKUP_BUDGET.distinctPerDay);
  });

  it('un compte NEUF depuis une adresse épuisée est refusé (429, code dédié) ; ailleurs il passe', async () => {
    const fastify = await app();
    await drainAddress(fastify, '203.0.113.7');

    const fromSameAddress = await ask(fastify, 900_000, 1, accountAt(999), '203.0.113.7');
    const fromElsewhere = await ask(fastify, 900_000, 1, accountAt(999), '198.51.100.9');

    expect(fromSameAddress.statusCode).toBe(429);
    expect(fromSameAddress.json()).toMatchObject({ success: false, code: 'IDENTITY_LOOKUP_BUDGET_EXCEEDED' });
    expect(Number(fromSameAddress.headers['retry-after'])).toBeGreaterThan(0);
    expect(fromElsewhere.statusCode).toBe(200);
    await fastify.close();
  }, 60_000);

  it('redemander depuis l’adresse épuisée ce qu’elle a déjà demandé ne coûte rien', async () => {
    const fastify = await app();
    await drainAddress(fastify, '203.0.113.7');

    expect((await ask(fastify, 1, 100, accountAt(999), '203.0.113.7')).statusCode).toBe(200);
    await fastify.close();
  }, 60_000);
});

describe('addressBucket — la portée d’une adresse', () => {
  it('une IPv4, mappée ou non, se compte seule', () => {
    expect(addressBucket('203.0.113.7')).toBe('203.0.113.7');
    expect(addressBucket('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(addressBucket('::ffff:cb00:7107')).toBe('203.0.113.7');
  });

  it('une IPv6 se compte sur son /64, quelle que soit son écriture', () => {
    expect(addressBucket('2001:db8:1:2:aaaa::1')).toBe('2001:db8:1:2::/64');
    expect(addressBucket('2001:0db8:0001:0002:ffff:ffff:ffff:ffff')).toBe('2001:db8:1:2::/64');
    expect(addressBucket('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(addressBucket('2001:DB8:1:2::9')).toBe('2001:db8:1:2::/64');
  });

  it('une adresse illisible se compte telle quelle, jamais dans une portée vide', () => {
    expect(addressBucket('')).toBe('unknown');
    expect(addressBucket('not-an-ip')).toBe('not-an-ip');
  });
});
