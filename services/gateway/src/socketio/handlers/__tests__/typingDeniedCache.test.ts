/**
 * #14478 — le verdict par paire de la frappe (`dm.typing`, blocage inclus)
 * est mis en cache `BoundedTtlCache` au-dessus de `pairAccessAmong` : une
 * rafale dans un salon peuplé ne relit pas niveaux et blocages à chaque
 * `typing:start`.
 *
 * API attendue (forme `typingIdentityCache.ts`) :
 * - `new TypingDeniedCache(prisma, { now? })` — horloge injectable ;
 * - `deniedAmong(typerId, viewerIds)` → `Set<string>` des lecteurs refusés
 *   (`allowed !== true`, comme `_typingDeniedAmong`) ;
 * - `evictExpired()` et `size`, pour prouver l'éviction périodique.
 *
 * TTL 30 000 ms, capacité 5 000. Une erreur de lecture lève et n'est pas
 * cachée ; seule une lecture réussie est mémorisée.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { TypingDeniedCache } from '../typingDeniedCache';
import { ADULT_BIRTH, messagingWorld } from '../../../__tests__/helpers/messaging-circle-world';

const TYPER = '6600000000000000000000a1';
const AUTRE_TYPER = '6600000000000000000000a2';
const CONNAISSANCE = '6600000000000000000000a3';
const AMI = '6600000000000000000000a4';
const INCONNU = '6600000000000000000000a5';
const BLOQUEUR = '6600000000000000000000a6';
const SANS_COMPTE = '6600000000000000000000a7';
const TTL_MS = 30_000;

function makeWorld() {
  const world = messagingWorld({
    links: [
      [TYPER, CONNAISSANCE, 'ACQUAINTANCE'],
      [TYPER, AMI, 'FRIEND'],
      [TYPER, BLOQUEUR, 'FRIEND'],
    ],
    users: [TYPER, AUTRE_TYPER, CONNAISSANCE, AMI, INCONNU, BLOQUEUR].map((id) => ({
      id,
      birthDate: ADULT_BIRTH,
      username: id,
      displayName: id,
      blockedUserIds: id === BLOQUEUR ? [TYPER, AUTRE_TYPER] : [],
    })),
  });
  const levelReads = jest.fn((...args: Parameters<typeof world.prisma.userRelation.findMany>) =>
    world.prisma.userRelation.findMany(...args),
  );
  const prisma = {
    ...world.prisma,
    userRelation: { ...world.prisma.userRelation, findMany: levelReads },
  };
  return { prisma, levelReads };
}

const denied = async (cache: TypingDeniedCache, typer: string, viewers: readonly string[]) =>
  [...(await cache.deniedAmong(typer, viewers))].sort();

describe('#14478 — TypingDeniedCache', () => {
  it('rend refusés l\'inconnu, le bloqueur et le compte absent, et garde la Connaissance et l\'Ami', async () => {
    const { prisma } = makeWorld();
    const cache = new TypingDeniedCache(prisma as never);

    await expect(denied(cache, TYPER, [CONNAISSANCE, AMI, INCONNU, BLOQUEUR, SANS_COMPTE])).resolves.toEqual(
      [BLOQUEUR, INCONNU, SANS_COMPTE].sort(),
    );
  });

  it('deux appels sur la même paire ne relisent qu\'une fois les niveaux', async () => {
    const { prisma, levelReads } = makeWorld();
    const cache = new TypingDeniedCache(prisma as never);

    await expect(denied(cache, TYPER, [CONNAISSANCE, INCONNU])).resolves.toEqual([INCONNU]);
    await expect(denied(cache, TYPER, [CONNAISSANCE, INCONNU])).resolves.toEqual([INCONNU]);

    expect(levelReads).toHaveBeenCalledTimes(1);
  });

  it('un lot mixte ne relit que les manques, en une seule lecture', async () => {
    const { prisma, levelReads } = makeWorld();
    const cache = new TypingDeniedCache(prisma as never);

    await cache.deniedAmong(TYPER, [CONNAISSANCE]);
    expect(levelReads).toHaveBeenCalledTimes(1);

    await expect(denied(cache, TYPER, [CONNAISSANCE, INCONNU, AMI])).resolves.toEqual([INCONNU]);
    expect(levelReads).toHaveBeenCalledTimes(2);

    // La seule lecture supplémentaire ne nomme que les deux manques.
    const lastCall = levelReads.mock.calls[levelReads.mock.calls.length - 1]?.[0] as
      | { where?: { OR?: readonly { userHighId?: { in?: readonly string[] }; userLowId?: { in?: readonly string[] } }[] } }
      | undefined;
    const named = new Set((lastCall?.where?.OR ?? []).flatMap((clause) => [...(clause.userHighId?.in ?? []), ...(clause.userLowId?.in ?? [])]));
    expect([...named].sort()).toEqual([AMI, INCONNU].sort());
  });

  it('la clé est par PAIRE : un autre frappeur ne réutilise pas le verdict du premier', async () => {
    const { prisma, levelReads } = makeWorld();
    const cache = new TypingDeniedCache(prisma as never);

    await cache.deniedAmong(TYPER, [INCONNU]);
    await cache.deniedAmong(AUTRE_TYPER, [INCONNU]);

    expect(levelReads).toHaveBeenCalledTimes(2);
  });

  it('une lecture en échec lève et n\'est pas cachée : la réessai relit et sert le verdict', async () => {
    const { prisma, levelReads } = makeWorld();
    let attempts = 0;
    const failing = {
      ...prisma,
      userRelation: {
        ...prisma.userRelation,
        findMany: jest.fn((...args: Parameters<typeof levelReads>) => {
          attempts += 1;
          if (attempts === 1) {
            // Premier appel de la lecture de niveaux : la base tombe.
            return Promise.reject(new Error('niveaux illisibles'));
          }
          return levelReads(...args);
        }),
      },
    };
    const cache = new TypingDeniedCache(failing as never);

    await expect(cache.deniedAmong(TYPER, [INCONNU])).rejects.toThrow('niveaux illisibles');
    await expect(denied(cache, TYPER, [INCONNU])).resolves.toEqual([INCONNU]);
    expect(levelReads).toHaveBeenCalledTimes(1);

    // Le verdict réussi est lui mémorisé.
    await expect(denied(cache, TYPER, [INCONNU])).resolves.toEqual([INCONNU]);
    expect(levelReads).toHaveBeenCalledTimes(1);
  });

  it('après le TTL, le verdict est relu — et l\'éviction périodique le réclame', async () => {
    const { prisma, levelReads } = makeWorld();
    let now = 1_000_000;
    const cache = new TypingDeniedCache(prisma as never, { now: () => now });

    await cache.deniedAmong(TYPER, [INCONNU]);
    expect(cache.size).toBe(1);
    expect(levelReads).toHaveBeenCalledTimes(1);

    now += TTL_MS + 1;
    cache.evictExpired();
    expect(cache.size).toBe(0);

    await expect(denied(cache, TYPER, [INCONNU])).resolves.toEqual([INCONNU]);
    expect(levelReads).toHaveBeenCalledTimes(2);
  });

  it('un lot vide ne lit rien et ne refuse personne', async () => {
    const { prisma, levelReads } = makeWorld();
    const cache = new TypingDeniedCache(prisma as never);

    await expect(cache.deniedAmong(TYPER, [])).resolves.toEqual(new Set());
    expect(levelReads).not.toHaveBeenCalled();
  });
});
