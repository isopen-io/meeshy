/**
 * Un filleul compte UNE fois (#26460) : l'inscription convertit le lien, et le client le redemande aussitôt. Seul un
 * MongoDB réel laisse deux appels lire « pas encore parrainé » avant qu'aucun des deux n'ait écrit.
 *
 * @jest-environment node
 */
import { afterAll, beforeAll, expect, it, jest } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../__tests__/helpers/mongod-suite';
import { AffiliateTrackingService } from '../AffiliateTrackingService';

jest.setTimeout(120_000);

const PAIRS = 20;
const id = (n: number): string => n.toString(16).padStart(24, '0');
const [sponsorOf, referredOf, tokenOf] = [(n: number) => id(1_000 + n), (n: number) => id(2_000 + n), (n: number) => id(3_000 + n)];
const everyPair = Array.from({ length: PAIRS }, (_, n) => n);
/** Le couple du parrainage ancien : à lui seul, pour qu'aucun des deux témoins ne dépende de l'autre. */
const OLDER_PAIR = PAIRS;

describeWithMongod('un parrainage converti deux fois en même temps, sur un MongoDB réel', () => {
  let mongo: ReplicaSet;
  let prisma: PrismaClient;

  const settle = async (pairs: readonly number[]): Promise<void> => {
    await prisma.user.createMany({ data: pairs.flatMap((n) => [sponsorOf(n), referredOf(n)]).map((userId) => ({
      id: userId, username: `u${userId}`, displayName: userId, firstName: 'U', lastName: 'U', password: 'x', email: `${userId}@example.org`, phoneNumber: `+${userId}`, systemLanguage: 'fr', regionalLanguage: 'fr',
    })) });
    await prisma.affiliateToken.createMany({ data: pairs.map((n) => ({ id: tokenOf(n), token: `aff-${n}`, name: 'lien', createdBy: sponsorOf(n), ...(n % 2 === 0 ? { maxUses: 3 } : {}) })) });
  };

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('affiliate_once'));
  });
  afterAll(async () => {
    await prisma?.$disconnect();
    await mongo?.stop();
  });

  it('une ligne, une place prise, une annonce, une amitié ; les deux appels reçoivent la même réponse', async () => {
    await settle(everyPair);
    const announced: string[] = [];
    const convert = (n: number) => AffiliateTrackingService.convertAffiliateVisit(prisma, `aff-${n}`, referredOf(n), undefined, ({ sponsorId }) => { announced.push(sponsorId); });

    const answers = await Promise.all(everyPair.map((n) => Promise.all([convert(n), convert(n), convert(n)])));

    const uses = await prisma.affiliateToken.findMany({ where: { id: { in: everyPair.map(tokenOf) } }, select: { currentUses: true } });
    expect(await prisma.affiliateRelation.count({ where: { affiliateTokenId: { in: everyPair.map(tokenOf) } } })).toBe(PAIRS);
    expect(uses.map(({ currentUses }) => currentUses)).toEqual(everyPair.map(() => 1));
    expect([...announced].sort()).toEqual(everyPair.map(sponsorOf));
    const sponsors = { in: everyPair.map(sponsorOf) };
    expect(await prisma.friendRequest.count({ where: { OR: [{ senderId: sponsors }, { receiverId: sponsors }] } })).toBe(PAIRS);
    for (const [first, second, third] of answers) {
      expect(first).toMatchObject({ success: true, data: { status: 'completed' } });
      expect([second, third]).toEqual([first, first]);
    }
  });

  it('un parrainage écrit avant cette règle, sous un autre identifiant, répond toujours', async () => {
    await settle([OLDER_PAIR]);
    const [sponsorId, referredId, tokenId, relationId] = [sponsorOf(OLDER_PAIR), referredOf(OLDER_PAIR), tokenOf(OLDER_PAIR), id(9_000)];
    await prisma.affiliateRelation.create({ data: { id: relationId, affiliateTokenId: tokenId, affiliateUserId: sponsorId, referredUserId: referredId, status: 'completed' } });

    await expect(AffiliateTrackingService.convertAffiliateVisit(prisma, `aff-${OLDER_PAIR}`, referredId)).resolves.toEqual({ success: true, data: { id: relationId, status: 'completed' } });
    expect(await prisma.affiliateRelation.count({ where: { referredUserId: referredId, affiliateTokenId: tokenId } })).toBe(1);
  });

  const tracesOf = async (n: number) => ({
    relations: await prisma.affiliateRelation.count({ where: { affiliateTokenId: tokenOf(n) } }),
    requests: await prisma.friendRequest.count({ where: { senderId: sponsorOf(n) } }),
    uses: (await prisma.affiliateToken.findUniqueOrThrow({ where: { id: tokenOf(n) }, select: { currentUses: true } })).currentUses,
  });

  it.each([
    ['désactivé', PAIRS + 1, { isActive: false }],
    ['supprimé', PAIRS + 2, { deletedAt: new Date() }],
  ] as const)('le lien d’un parrain %s ne parraine plus personne', async (_state, n, data) => {
    await settle([n]);
    await prisma.user.update({ where: { id: sponsorOf(n) }, data });

    await expect(AffiliateTrackingService.convertAffiliateVisit(prisma, `aff-${n}`, referredOf(n))).resolves.toEqual({ success: false, error: 'Token invalide' });
    expect(await tracesOf(n)).toEqual({ relations: 0, requests: 0, uses: 0 });
  });

  it('personne ne se parraine soi-même', async () => {
    const n = PAIRS + 3;
    await settle([n]);

    await expect(AffiliateTrackingService.convertAffiliateVisit(prisma, `aff-${n}`, sponsorOf(n))).resolves.toEqual({ success: false, error: 'Token invalide' });
    expect(await tracesOf(n)).toEqual({ relations: 0, requests: 0, uses: 0 });
  });
});
