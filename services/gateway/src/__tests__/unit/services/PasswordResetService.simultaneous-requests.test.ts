/**
 * Trois demandes de réinitialisation par heure et par adresse, cinq par IP, même quand elles
 * partent toutes ensemble : chaque demande admise prend sa place avant tout envoi.
 *
 * @jest-environment node
 */
import { afterEach, describe, expect, it } from '@jest/globals';
import { RedisCacheStore } from '../../../services/CacheStore';
import { PasswordResetService } from '../../../services/PasswordResetService';

type Demand = { readonly email: string; readonly ipAddress: string };

const openStores: RedisCacheStore[] = [];
afterEach(async () => {
  await Promise.all(openStores.splice(0).map((store) => store.close()));
});

/** Le vrai magasin, sur sa mémoire ; chaque recherche de compte est une demande que le plafond a laissée passer. */
const desk = () => {
  const admitted: string[] = [];
  const refused: string[] = [];
  const prisma = {
    user: {
      findFirst: async ({ where }: { readonly where: { readonly email: { readonly equals: string } } }) => {
        admitted.push(where.email.equals);
        return null;
      },
    },
    securityEvent: {
      create: async ({ data }: { readonly data: { readonly eventType: string } }) => refused.push(data.eventType),
    },
  };
  const store = new RedisCacheStore('');
  openStores.push(store);
  const service = new PasswordResetService(prisma as never, store, {} as never, { lookup: async () => null } as never, '');
  const ask = (demands: readonly Demand[]) => Promise.all(demands.map((demand) => service.requestPasswordReset({ ...demand, userAgent: 'jest' })));
  return { ask, admitted, refused };
};

const times = (count: number, demand: (index: number) => Demand) => Array.from({ length: count }, (_, index) => demand(index));

describe('le plafond des demandes de réinitialisation, sous demandes simultanées', () => {
  it('laisse passer trois demandes sur vingt pour une même adresse, quelle que soit la casse, avec la même réponse pour toutes', async () => {
    const { ask, admitted, refused } = desk();

    const answers = await ask(times(20, (index) => ({ email: index % 2 ? 'Ana@Example.test' : 'ana@example.test', ipAddress: `10.0.0.${index}` })));

    expect(admitted).toHaveLength(3);
    expect(refused).toEqual(Array.from({ length: 17 }, () => 'RATE_LIMIT_EXCEEDED'));
    expect(new Set(answers.map((answer) => JSON.stringify(answer))).size).toBe(1);
  });

  it('laisse passer cinq demandes sur vingt pour une même IP, sur des adresses différentes', async () => {
    const { ask, admitted } = desk();

    await ask(times(20, (index) => ({ email: `p${index}@example.test`, ipAddress: '10.0.0.1' })));

    expect(admitted).toHaveLength(5);
  });

  it('une demande refusée ne coûte rien : ni à l’IP qui insiste sur une adresse, ni à l’adresse visée par une IP épuisée', async () => {
    const { ask, admitted } = desk();
    await ask(times(20, () => ({ email: 'ana@example.test', ipAddress: '10.0.0.1' })));
    expect(admitted).toHaveLength(3);

    await ask(times(2, (index) => ({ email: `voisin${index}@example.test`, ipAddress: '10.0.0.1' })));
    expect(admitted).toHaveLength(5);

    await ask(times(5, () => ({ email: 'ben@example.test', ipAddress: '10.0.0.1' })));
    expect(admitted).toHaveLength(5);

    await ask(times(5, (index) => ({ email: 'ben@example.test', ipAddress: `10.0.1.${index}` })));
    expect(admitted).toHaveLength(8);
  });
});
