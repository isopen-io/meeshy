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

describeWithMongod('un parrainage converti deux fois en même temps, sur un MongoDB réel', () => {
  let mongo: ReplicaSet;
  let prisma: PrismaClient;

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('affiliate_once'));
    await prisma.user.createMany({ data: everyPair.flatMap((n) => [sponsorOf(n), referredOf(n)]).map((userId) => ({
      id: userId, username: `u${userId}`, displayName: userId, firstName: 'U', lastName: 'U', password: 'x', email: `${userId}@example.org`, phoneNumber: `+${userId}`, systemLanguage: 'fr', regionalLanguage: 'fr',
    })) });
    await prisma.affiliateToken.createMany({ data: everyPair.map((n) => ({ id: tokenOf(n), token: `aff-${n}`, name: 'lien', createdBy: sponsorOf(n), ...(n % 2 === 0 ? { maxUses: 3 } : {}) })) });
  });
  afterAll(async () => {
    await prisma?.$disconnect();
    await mongo?.stop();
  });

  it('une ligne, une place prise, une annonce, une amitié ; les deux appels reçoivent la même réponse', async () => {
    const announced: string[] = [];
    const convert = (n: number) => AffiliateTrackingService.convertAffiliateVisit(prisma, `aff-${n}`, referredOf(n), undefined, ({ sponsorId }) => { announced.push(sponsorId); });

    const answers = await Promise.all(everyPair.map((n) => Promise.all([convert(n), convert(n), convert(n)])));

    const uses = await prisma.affiliateToken.findMany({ select: { currentUses: true } });
    expect(await prisma.affiliateRelation.count()).toBe(PAIRS);
    expect(uses.map(({ currentUses }) => currentUses)).toEqual(everyPair.map(() => 1));
    expect([...announced].sort()).toEqual(everyPair.map(sponsorOf));
    expect(await prisma.friendRequest.count()).toBe(PAIRS);
    for (const [first, second, third] of answers) {
      expect(first).toMatchObject({ success: true, data: { status: 'completed' } });
      expect([second, third]).toEqual([first, first]);
    }
  });

  it('un parrainage écrit avant cette règle, sous un autre identifiant, répond toujours', async () => {
    const [sponsorId, referredId, tokenId, relationId] = [sponsorOf(0), referredOf(1), tokenOf(0), id(9_000)];
    await prisma.affiliateRelation.create({ data: { id: relationId, affiliateTokenId: tokenId, affiliateUserId: sponsorId, referredUserId: referredId, status: 'completed' } });

    await expect(AffiliateTrackingService.convertAffiliateVisit(prisma, 'aff-0', referredId)).resolves.toEqual({ success: true, data: { id: relationId, status: 'completed' } });
    expect(await prisma.affiliateRelation.count({ where: { referredUserId: referredId, affiliateTokenId: tokenId } })).toBe(1);
  });
});
