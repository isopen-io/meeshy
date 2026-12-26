/**
 * Un succès dont l'annonce a échoué s'annonce plus tard, une seule fois (#26558). Seule la base réelle refuse une
 * seconde ligne de même identifiant, et seul le vrai service de notification dit « null » d'une panne.
 *
 * @jest-environment node
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { ACHIEVEMENT_FAMILIES, familyId } from '@meeshy/shared/types/achievement-families';
import { achievementKey } from '@meeshy/shared/types/achievement-catalog';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../../__tests__/helpers/mongod-suite';
import { announceDueAchievements, graveEtAnnonce } from '../AchievementAnnounce';
import { createAnnounceBacklog, useAnnounceBacklog, type AnnounceBacklog } from '../announceBacklog';

jest.setTimeout(120_000);

const USER = '00000000000000000000a001';
const FAMILY = ACHIEVEMENT_FAMILIES.find((family) => familyId(family) === 'conversation.join.count')!;
const HOUR = 60 * 60 * 1000;

type Failure = 'refused' | 'answer-lost';

/** Le vrai client, dont la prochaine écriture de `model` tombe : refusée, ou faite sans que la réponse revienne. */
const failingOnce = (prisma: PrismaClient, model: 'notification' | 'engagementMilestone', failure: Failure, when: (data: { milestoneKey?: string }) => boolean = () => true): PrismaClient => {
  const pending = { armed: true };
  const create = async ({ args, query }: { args: { data: unknown }; query: (args: unknown) => Promise<unknown> }) => {
    if (!pending.armed || !when(args.data as { milestoneKey?: string })) return query(args);
    pending.armed = false;
    if (failure === 'answer-lost') await query(args);
    throw new Error('base injoignable');
  };
  return prisma.$extends({ query: { [model]: { create } } }) as unknown as PrismaClient;
};

describeWithMongod('l’annonce d’un succès survit à une panne, sur un MongoDB réel', () => {
  let mongo: ReplicaSet;
  let prisma: PrismaClient;
  let backlog: AnnounceBacklog;

  const gesture = (db: PrismaClient, valeur = 1) => graveEtAnnonce({ prisma: db, userId: USER, family: FAMILY, valeur, origin: 'geste' });
  const announced = async () => (await prisma.notification.findMany({ where: { userId: USER }, select: { metadata: true } }))
    .map(({ metadata }) => (metadata as { achievementKey?: string }).achievementKey);
  const graved = () => prisma.engagementMilestone.count({ where: { userId: USER, milestoneType: 'achievement' } });

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('achievement_announce'));
    await prisma.user.create({ data: { id: USER, username: 'ada', displayName: 'Ada', firstName: 'Ada', lastName: 'L', password: 'x', email: 'ada@example.org', phoneNumber: '+33600000001', systemLanguage: 'fr', regionalLanguage: 'fr' } });
  });
  beforeEach(async () => {
    await Promise.all([prisma.notification.deleteMany(), prisma.engagementMilestone.deleteMany(), prisma.gloryLedger.deleteMany(), prisma.userPreferences.deleteMany()]);
    backlog = createAnnounceBacklog(() => null);
    useAnnounceBacklog(backlog);
  });
  afterAll(async () => {
    await prisma?.$disconnect();
    await mongo?.stop();
  });

  it('la base tombe pendant l’annonce : le succès est acquis, et le rejeu l’annonce', async () => {
    await gesture(failingOnce(prisma, 'notification', 'refused'));
    expect([await graved(), await announced()]).toEqual([1, []]);

    await announceDueAchievements(prisma);

    expect(await announced()).toEqual([achievementKey(FAMILY, 1)]);
    expect(await backlog.pending()).toEqual([]);
  });

  it('la réponse se perd après l’écriture : rien n’est annoncé deux fois', async () => {
    await gesture(failingOnce(prisma, 'notification', 'answer-lost'));

    await announceDueAchievements(prisma);

    expect(await announced()).toEqual([achievementKey(FAMILY, 1)]);
    expect(await backlog.pending()).toEqual([]);
  });

  it('deux rejeux en même temps n’écrivent qu’une notification', async () => {
    await gesture(failingOnce(prisma, 'notification', 'refused'));

    await Promise.all([announceDueAchievements(prisma), announceDueAchievements(prisma), announceDueAchievements(prisma)]);

    expect(await announced()).toEqual([achievementKey(FAMILY, 1)]);
  });

  it('la base tombe au palier suivant : le palier déjà gravé s’annonce quand même', async () => {
    const key = achievementKey(FAMILY, 100);

    await expect(gesture(failingOnce(prisma, 'engagementMilestone', 'refused', ({ milestoneKey }) => milestoneKey === key), 100)).rejects.toThrow('base injoignable');

    expect(await announced()).toEqual([achievementKey(FAMILY, 10)]);
  });

  it('un compte qui a coupé ces notifications n’attend aucun rejeu', async () => {
    await prisma.userPreferences.create({ data: { userId: USER, notification: { gameEnabled: false } } });

    await gesture(prisma);

    expect([await announced(), await backlog.pending()]).toEqual([[], []]);
  });

  describe('le rejeu', () => {
    const due = (tier: number, since = Date.now()) => backlog.record({ userId: USER, family: familyId(FAMILY), tier, since });

    it('n’annonce que le plus haut palier d’une même famille', async () => {
      await due(1);
      await due(10);

      await announceDueAchievements(prisma);

      expect(await announced()).toEqual([achievementKey(FAMILY, 10)]);
      expect(await backlog.pending()).toEqual([]);
    });

    it('abandonne une annonce vieille de plus d’une semaine : elle ne célèbre plus rien', async () => {
      await due(1, Date.now() - 8 * 24 * HOUR);

      await announceDueAchievements(prisma);

      expect([await announced(), await backlog.pending()]).toEqual([[], []]);
    });
  });
});
