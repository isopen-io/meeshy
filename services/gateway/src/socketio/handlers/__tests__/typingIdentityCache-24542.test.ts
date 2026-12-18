/**
 * #24542 — LE CACHE D'IDENTITÉ DE FRAPPE, INTERROGÉ PAR SA PROPRE PORTE.
 *
 * Trois des témoins de cette unité vivaient dans les suites de `StatusHandler`
 * et atteignaient `(handler as any).identityCache` **comme une `Map` nue** : la
 * borne FIFO, l'éviction périodique, et les deux espaces de noms de
 * l'invalidation. Aucune des trois n'est une propriété du handler — et un témoin
 * qui lit un champ privé par un cast atteste un AGENCEMENT, pas un comportement
 * (`CLAUDE.md` : « tester à travers l'API publique, exclusivement »).
 *
 * Ce qui reste prouvé côté handler est ce qui n'appartient qu'à lui : que sa
 * minuterie de ménage balaie bien CE cache en plus de l'étranglement
 * (`StatusHandler.test.ts`, via la couture `identityCache` de ses dépendances).
 *
 * @jest-environment node
 */

import { describe, it, expect, beforeEach, jest } from '@jest/globals';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: () => ({ debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() }),
  },
}));

import { TypingIdentityCache } from '../typingIdentityCache';

const USER_ID = '507f1f77bcf86cd799439012';
/** La borne de l'unité, et la seule raison pour laquelle ce témoin est lent. */
const MAX_SIZE = 5_000;
const TTL_MS = 60_000;

function makePrisma() {
  const user = {
    findUnique: jest.fn<any>().mockImplementation(async ({ where }: any) => ({
      id: where.id,
      username: `handle-${where.id}`,
      firstName: null,
      lastName: null,
      displayName: `Nom de ${where.id}`,
    })),
  };
  const participant = {
    findUnique: jest.fn<any>().mockImplementation(async ({ where }: any) => ({
      id: where.id,
      displayName: `Invité ${where.id}`,
      nickname: null,
    })),
  };
  return { user, participant } as any;
}

describe('#24542 — TypingIdentityCache', () => {
  let prisma: ReturnType<typeof makePrisma>;
  let cache: TypingIdentityCache;

  beforeEach(() => {
    jest.useRealTimers();
    prisma = makePrisma();
    cache = new TypingIdentityCache(prisma);
  });

  describe("l'identité servie", () => {
    it("suit l'ordre displayName explicite > « Prénom Nom » > handle", async () => {
      prisma.user.findUnique.mockResolvedValueOnce({
        id: USER_ID, username: 'bob', firstName: 'Bob', lastName: 'Jones', displayName: null,
      });
      await expect(cache.resolve(USER_ID, false)).resolves.toEqual({
        username: 'bob', displayName: 'Bob Jones',
      });

      const other = new TypingIdentityCache(prisma);
      prisma.user.findUnique.mockResolvedValueOnce({
        id: USER_ID, username: 'bob', firstName: null, lastName: null, displayName: null,
      });
      await expect(other.resolve(USER_ID, false)).resolves.toEqual({
        username: 'bob', displayName: 'bob',
      });
    });

    it("rend le nom d'affichage en guise de handle pour un anonyme, qui n'en a pas", async () => {
      prisma.participant.findUnique.mockResolvedValueOnce({
        id: 'participant-1', displayName: 'Alice', nickname: 'Lili',
      });
      await expect(cache.resolve('participant-1', true)).resolves.toEqual({
        username: 'Lili', displayName: 'Lili',
      });
      expect(prisma.user.findUnique).not.toHaveBeenCalled();
    });

    it('ne met RIEN en cache quand la ligne est absente — un compte qui paraît ne reste pas muet une minute', async () => {
      prisma.user.findUnique.mockResolvedValueOnce(null);
      await expect(cache.resolve(USER_ID, false)).resolves.toBeNull();

      await expect(cache.resolve(USER_ID, false)).resolves.not.toBeNull();
      expect(prisma.user.findUnique).toHaveBeenCalledTimes(2);
    });
  });

  describe('la clé, et ses deux espaces de noms', () => {
    it("une entrée d'inscrit ne répond pas à la question d'un anonyme de même identifiant", async () => {
      await cache.resolve(USER_ID, false);
      await cache.resolve(USER_ID, true);

      expect(prisma.user.findUnique).toHaveBeenCalledTimes(1);
      expect(prisma.participant.findUnique).toHaveBeenCalledTimes(1);
    });

    it("l'invalidation efface les DEUX — un appelant connaît un compte, pas sa sorte", async () => {
      await cache.resolve(USER_ID, false);
      await cache.resolve(USER_ID, true);

      cache.invalidate(USER_ID);

      await cache.resolve(USER_ID, false);
      await cache.resolve(USER_ID, true);
      expect(prisma.user.findUnique).toHaveBeenCalledTimes(2);
      expect(prisma.participant.findUnique).toHaveBeenCalledTimes(2);
    });
  });

  describe('sa borne et son terme', () => {
    it('ne relit pas la base tant que le terme tient', async () => {
      await cache.resolve(USER_ID, false);
      await cache.resolve(USER_ID, false);

      expect(prisma.user.findUnique).toHaveBeenCalledTimes(1);
    });

    it('relit la base une fois le terme passé', async () => {
      jest.useFakeTimers();
      jest.setSystemTime(1_000_000);
      const timed = new TypingIdentityCache(prisma);

      await timed.resolve(USER_ID, false);
      jest.setSystemTime(1_000_000 + TTL_MS + 1);
      await timed.resolve(USER_ID, false);

      expect(prisma.user.findUnique).toHaveBeenCalledTimes(2);
    });

    it("tient sa capacité en évinçant la plus ANCIENNE entrée, et l'évincée se relit", async () => {
      for (let i = 0; i < MAX_SIZE; i++) {
        await cache.resolve(`remplissage-${i}`, false);
      }
      prisma.user.findUnique.mockClear();

      // La 5 001ᵉ entrée évince `remplissage-0`, la plus ancienne — et la
      // preuve est qu'elle se relit, pendant que la plus récente ne se relit
      // pas. Compter les entrées exigerait d'ouvrir la carte ; les relectures
      // disent la même chose par la porte.
      await cache.resolve(USER_ID, false);

      await cache.resolve('remplissage-0', false);
      await cache.resolve(`remplissage-${MAX_SIZE - 1}`, false);

      expect(prisma.user.findUnique).toHaveBeenCalledTimes(2);
      expect(prisma.user.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'remplissage-0' } }),
      );
    });

    it("l'éviction périodique RÉCLAME ce que le terme a périmé, et c'est de la mémoire", async () => {
      jest.useFakeTimers();
      jest.setSystemTime(2_000_000);
      const timed = new TypingIdentityCache(prisma);

      await timed.resolve(USER_ID, false);
      await timed.resolve('participant-1', true);
      expect(timed.size).toBe(2);

      jest.setSystemTime(2_000_000 + TTL_MS + 1);
      timed.evictExpired();

      // Aucune RÉPONSE n'aurait pu dire cela : une entrée périmée se périme
      // aussi à la lecture, et `set` balaie déjà quand il insère à capacité.
      // L'éviction périodique ne rend pas de la fraîcheur, elle rend de la
      // place — donc le témoin l'interroge là où elle agit.
      expect(timed.size).toBe(0);
    });
  });
});
