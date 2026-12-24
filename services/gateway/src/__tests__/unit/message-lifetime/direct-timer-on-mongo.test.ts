/**
 * #26334 — le minuteur d'une conversation directe sur un MongoDB RÉEL : qui l'on
 * attend, ce qui l'arme, et ce qu'une lecture tombée ne doit jamais faire.
 *
 * @jest-environment node
 */
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../helpers/mongod-suite';
import { lifetimeAtSend, startLifetimesNobodyAwaits, startMessageLifetimes } from '../../../services/messaging/messageLifetime';
import { clearPrivacyPreferencesCache } from '../../../services/preferences/privacy-cache';
import {
  account, awaiting, DAY, directWorld, failing, fromNow, HOUR, member, message, sameBlood, withholdsReceipts, type RealPrisma,
} from './world-on-mongo';

jest.setTimeout(120_000);

const ONE_HOUR = 3600;

describeWithMongod('le minuteur d’une directe, sur un MongoDB réel', () => {
  let mongo: ReplicaSet;
  let prisma: RealPrisma;
  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('message_lifetime_direct'));
  });
  afterAll(async () => {
    await prisma?.$disconnect();
    await mongo?.stop();
  });
  beforeEach(async () => {
    clearPrivacyPreferencesCache();
    await prisma.$runCommandRaw({ dropDatabase: 1 });
  });

  type Stamp = { readonly lifetimeStartedAt?: Date | null };
  const sentBy = async (senderId: string, conversationId: string, db: RealPrisma = prisma) =>
    (await lifetimeAtSend(db as never, { conversationId, senderId })) as Stamp;
  const timerOf = async (id: string) =>
    (await prisma.message.findUniqueOrThrow({ where: { id }, select: { lifetimeStartedAt: true, lifetimeEndsAt: true } }));
  const receivedBy = (participantId: string, sent: { id: string; conversationId: string; senderId: string }, at: Date, db: RealPrisma = prisma) =>
    startMessageLifetimes(db as never, {
      conversationId: sent.conversationId, participantId, at,
      messages: [{ id: sent.id, senderId: sent.senderId, lifetimeSeconds: ONE_HOUR, lifetimeStartedAt: null }],
    });

  describe('un fantôme n’est pas attendu, sauf de son Sang (#25217)', () => {
    it('hors du Sang : le minuteur part à l’envoi', async () => {
      const { bob, conv, a } = await directWorld(prisma, ONE_HOUR);
      await withholdsReceipts(prisma, bob.id);
      expect((await sentBy(a.id, conv.id)).lifetimeStartedAt).toEqual(expect.any(Date));
    });

    it('du même Sang : sa réception est visible, donc on l’attend, et c’est elle qui arme', async () => {
      const { alice, bob, conv, a, b } = await directWorld(prisma, ONE_HOUR);
      await sameBlood(prisma, alice.id, bob.id);
      await withholdsReceipts(prisma, bob.id);
      expect((await sentBy(a.id, conv.id)).lifetimeStartedAt).toBeNull();

      const sent = await message(prisma, conv.id, a.id, awaiting(ONE_HOUR, fromNow(-HOUR)));
      const receivedAt = new Date();
      await receivedBy(b.id, sent, receivedAt);
      expect(await timerOf(sent.id)).toEqual({ lifetimeStartedAt: receivedAt, lifetimeEndsAt: new Date(receivedAt.getTime() + HOUR) });
    });
  });

  describe('une lecture tombée ne fait jamais partir un minuteur', () => {
    it('à l’envoi : le réglage du pair est illisible, on l’attend', async () => {
      const { conv, a } = await directWorld(prisma, ONE_HOUR);
      expect((await sentBy(a.id, conv.id, failing(prisma, 'userPreferences', 'userPreference'))).lifetimeStartedAt).toBeNull();
    });

    it('à l’envoi : le lien de Sang d’un fantôme est illisible, on l’attend', async () => {
      const { bob, conv, a } = await directWorld(prisma, ONE_HOUR);
      await withholdsReceipts(prisma, bob.id);
      expect((await sentBy(a.id, conv.id, failing(prisma, 'userRelation', 'friendRequest'))).lifetimeStartedAt).toBeNull();
    });

    it('à la réception : celui dont le réglage est illisible n’arme rien — l’échéance dirait qu’il a reçu', async () => {
      const { conv, a, b } = await directWorld(prisma, ONE_HOUR);
      const sent = await message(prisma, conv.id, a.id, awaiting(ONE_HOUR, fromNow(-HOUR)));
      await receivedBy(b.id, sent, new Date(), failing(prisma, 'userPreferences', 'userPreference'));
      expect((await timerOf(sent.id)).lifetimeStartedAt).toBeNull();
    });

    it('au changement de réglage : ce qui attendait, plus vieux que la durée, reste entier', async () => {
      const { bob, conv, a } = await directWorld(prisma, ONE_HOUR);
      const sent = await message(prisma, conv.id, a.id, awaiting(ONE_HOUR, fromNow(-2 * HOUR)));
      const before = await timerOf(sent.id);
      await startLifetimesNobodyAwaits(failing(prisma, 'userPreferences', 'userPreference') as never, bob.id);
      expect(await timerOf(sent.id)).toEqual(before);
    });
  });

  describe('le départ du minuteur ne se lit nulle part à côté de lui', () => {
    const writtenAt = fromNow(-HOUR);
    const waitingSince = async (conversationId: string, senderId: string) =>
      message(prisma, conversationId, senderId, { ...awaiting(ONE_HOUR, writtenAt), updatedAt: writtenAt });
    const clockOf = (id: string) => prisma.message.findUniqueOrThrow({ where: { id }, select: { updatedAt: true, lifetimeStartedAt: true } });

    it('la réception n’avance pas `updatedAt`, que l’auteur reçoit avec son message', async () => {
      const { conv, a, b } = await directWorld(prisma, ONE_HOUR);
      const sent = await waitingSince(conv.id, a.id);
      const at = new Date();
      await receivedBy(b.id, sent, at);
      expect(await clockOf(sent.id)).toEqual({ updatedAt: writtenAt, lifetimeStartedAt: at });
    });

    it('la bascule du pair en fantôme non plus', async () => {
      const { bob, conv, a } = await directWorld(prisma, ONE_HOUR);
      const sent = await waitingSince(conv.id, a.id);
      await withholdsReceipts(prisma, bob.id);
      const at = new Date();
      await startLifetimesNobodyAwaits(prisma as never, bob.id, at);
      expect(await clockOf(sent.id)).toEqual({ updatedAt: writtenAt, lifetimeStartedAt: at });
    });

    it('l’auteur ne le lit pas sur ses propres notifications ; celles du destinataire s’arrêtent avec le message', async () => {
      const { alice, bob, conv, a, b } = await directWorld(prisma, ONE_HOUR);
      const sent = await waitingSince(conv.id, a.id);
      const engraved = sent.lifetimeEndsAt as Date;
      const about = (userId: string, type: string) => prisma.notification.create({
        data: { userId, type, content: 'x', priority: 'low', messageId: sent.id, expiresAt: engraved } as never,
      });
      const [reaction, announced] = [await about(alice.id, 'message_reaction'), await about(bob.id, 'new_message')];
      const at = new Date();
      await receivedBy(b.id, sent, at);
      const endOf = async (id: string) => (await prisma.notification.findUniqueOrThrow({ where: { id } })).expiresAt;
      expect([await endOf(reaction.id), await endOf(announced.id)]).toEqual([engraved, new Date(at.getTime() + HOUR)]);
    });

    it('de deux réceptions au même instant, une seule le fait partir', async () => {
      const { conv, a, b } = await directWorld(prisma, ONE_HOUR);
      const sent = await waitingSince(conv.id, a.id);
      const instants = Array.from({ length: 8 }, (_, n) => new Date(Date.now() - n * 1000));
      await Promise.all(instants.map((at) => receivedBy(b.id, sent, at)));
      const { lifetimeStartedAt, lifetimeEndsAt } = await timerOf(sent.id);
      expect(instants).toContainEqual(lifetimeStartedAt);
      expect((lifetimeEndsAt as Date).getTime() - (lifetimeStartedAt as Date).getTime()).toBe(HOUR);
    });
  });

  describe('le pair devient fantôme', () => {
    const becomesGhost = async (userId: string, at?: Date) => {
      await withholdsReceipts(prisma, userId);
      clearPrivacyPreferencesCache();
      await startLifetimesNobodyAwaits(prisma as never, userId, at);
    };

    it('ce qui n’attendait que lui part de la BASCULE, et vit sa durée entière — même envoyé il y a trois heures', async () => {
      const { bob, conv, a } = await directWorld(prisma, ONE_HOUR);
      const sent = await message(prisma, conv.id, a.id, awaiting(ONE_HOUR, fromNow(-3 * HOUR)));
      const at = new Date();
      await becomesGhost(bob.id, at);
      expect(await timerOf(sent.id)).toEqual({ lifetimeStartedAt: at, lifetimeEndsAt: new Date(at.getTime() + HOUR) });
    });

    it('la durée gravée fait foi : désactivée depuis dans la conversation, le message part quand même', async () => {
      const { bob, conv, a } = await directWorld(prisma, ONE_HOUR);
      const sent = await message(prisma, conv.id, a.id, awaiting(ONE_HOUR, fromNow(-HOUR)));
      await prisma.conversation.update({ where: { id: conv.id }, data: { messageLifetimeSeconds: null } });
      const at = new Date();
      await becomesGhost(bob.id, at);
      expect((await timerOf(sent.id)).lifetimeEndsAt).toEqual(new Date(at.getTime() + HOUR));
    });

    it('ce que son Sang lui a écrit l’attend toujours : sa réception lui reste visible', async () => {
      const { alice, bob, conv, a } = await directWorld(prisma, ONE_HOUR);
      await sameBlood(prisma, alice.id, bob.id);
      const sent = await message(prisma, conv.id, a.id, awaiting(ONE_HOUR, fromNow(-3 * HOUR)));
      await becomesGhost(bob.id);
      expect((await timerOf(sent.id)).lifetimeStartedAt).toBeNull();
    });

    it('ne touche ni ses propres messages, ni un message supprimé, ni un minuteur parti au plus tard', async () => {
      const { bob, conv, a, b } = await directWorld(prisma, ONE_HOUR);
      const mine = await message(prisma, conv.id, b.id, awaiting(ONE_HOUR, fromNow(-HOUR)));
      const deleted = await message(prisma, conv.id, a.id, { ...awaiting(ONE_HOUR, fromNow(-HOUR)), deletedAt: fromNow(-HOUR) });
      const longAgo = await message(prisma, conv.id, a.id, { ...awaiting(365 * 24 * ONE_HOUR, fromNow(-31 * DAY)) });
      const before = await Promise.all([mine, deleted, longAgo].map(({ id }) => timerOf(id)));
      await becomesGhost(bob.id);
      expect(await Promise.all([mine, deleted, longAgo].map(({ id }) => timerOf(id)))).toEqual(before);
    });

    it('ne se limite pas à une fournée', async () => {
      const { bob, conv, a } = await directWorld(prisma, ONE_HOUR);
      await prisma.message.createMany({
        data: Array.from({ length: 1_100 }, (_, n) => ({
          conversationId: conv.id, senderId: a.id, content: `m${n}`, deletedAt: null, ...awaiting(ONE_HOUR, fromNow(-HOUR + n)),
        })) as never,
      });
      await becomesGhost(bob.id);
      expect(await prisma.message.count({ where: { conversationId: conv.id, lifetimeStartedAt: { not: null } } })).toBe(1_100);
    });

    it('un autre membre qui partage sa réception retient encore le minuteur', async () => {
      const { bob, conv, a } = await directWorld(prisma, ONE_HOUR);
      const third = await account(prisma);
      await member(prisma, conv.id, third.id);
      const sent = await message(prisma, conv.id, a.id, awaiting(ONE_HOUR, fromNow(-HOUR)));
      await becomesGhost(bob.id);
      expect((await timerOf(sent.id)).lifetimeStartedAt).toBeNull();
    });
  });
});
