/**
 * #26334 — l'échéance de la durée de vie : posée à l'envoi, armée à la réception.
 */
import { lifetimeAtSend, startMessageLifetimes, startLifetimesNobodyAwaits } from '../messageLifetime';
import { clearPrivacyPreferencesCache } from '../../preferences/privacy-cache';

const NOW = new Date('2026-12-24T10:00:00.000Z');
const HOUR = 3600;
const plus = (seconds: number) => new Date(NOW.getTime() + seconds * 1000);

const AWA = { id: 'p-awa', userId: 'u-awa' };
const BOB = { id: 'p-bob', userId: 'u-bob' };

type Setup = {
  readonly conversation?: { readonly type: string; readonly messageLifetimeSeconds?: number | null } | null;
  readonly participants?: ReadonlyArray<{ id: string; userId: string | null }>;
  readonly ghosts?: readonly string[];
  readonly waiting?: ReadonlyArray<Record<string, unknown>>;
  readonly entries?: ReadonlyArray<{ messageId: string; participantId: string; deliveredAt: Date | null }>;
};

type RawStart = {
  readonly updates: ReadonlyArray<{
    readonly q: { readonly _id: { readonly $in: ReadonlyArray<{ readonly $oid: string }> } };
    readonly u: { readonly $set: Readonly<Record<'lifetimeStartedAt' | 'lifetimeEndsAt', { readonly $date: string }>> };
  }>;
};

/** Les départs gravés. La commande elle-même se prouve sur un MongoDB (`direct-timer-on-mongo.test.ts`). */
const startsOf = (prisma: ReturnType<typeof fakePrisma>) =>
  prisma.$runCommandRaw.mock.calls.flatMap(([{ updates }]) => updates.map(({ q, u }) => ({
    ids: q._id.$in.map(({ $oid }) => $oid),
    startedAt: new Date(u.$set.lifetimeStartedAt.$date),
    endsAt: new Date(u.$set.lifetimeEndsAt.$date),
  })));

function fakePrisma(setup: Setup) {
  const participants = setup.participants ?? [AWA, BOB];
  return {
    conversation: { findUnique: jest.fn(async () => setup.conversation ?? null) },
    participant: {
      findMany: jest.fn(async ({ where }: { where: { userId?: string } }) =>
        where.userId === undefined
          ? participants
          : participants.filter((p) => p.userId === where.userId).map((p) => ({ id: p.id, conversationId: 'c1' }))),
    },
    message: { findMany: jest.fn(async () => setup.waiting ?? []) },
    $runCommandRaw: jest.fn(async (_command: RawStart) => ({ ok: 1, n: 1, nModified: 1 })),
    notification: { updateMany: jest.fn(async () => ({ count: 0 })) },
    messageStatusEntry: { findMany: jest.fn(async () => setup.entries ?? []) },
    userPreferences: {
      findMany: jest.fn(async () =>
        (setup.ghosts ?? []).map((userId) => ({ userId, privacy: { showDeliveryReceipts: false } }))),
    },
    userPreference: { findMany: jest.fn(async () => []) },
    // Personne n'est du Sang de personne : le lien réel est prouvé sur un MongoDB (`direct-timer-on-mongo.test.ts`).
    userRelation: { findMany: jest.fn(async () => []) },
    friendRequest: { findMany: jest.fn(async () => []) },
    user: { findMany: jest.fn(async () => []), findUnique: jest.fn(async () => null) },
  };
}

beforeEach(() => clearPrivacyPreferencesCache());

describe('lifetimeAtSend', () => {
  const send = (setup: Setup) =>
    lifetimeAtSend(fakePrisma(setup) as never, { conversationId: 'c1', senderId: AWA.id, now: NOW });

  it('groupe : l’échéance est l’envoi plus la durée', async () => {
    expect(await send({ conversation: { type: 'group', messageLifetimeSeconds: HOUR } })).toEqual({
      lifetimeSeconds: HOUR, lifetimeStartedAt: NOW, lifetimeEndsAt: plus(HOUR),
    });
  });

  it('directe : le minuteur attend la réception du pair, et part au plus tard 30 jours après l’envoi', async () => {
    expect(await send({ conversation: { type: 'direct', messageLifetimeSeconds: HOUR } })).toEqual({
      lifetimeSeconds: HOUR, lifetimeStartedAt: null, lifetimeEndsAt: plus(30 * 24 * HOUR + HOUR),
    });
  });

  it('directe : un pair fantôme ne compte pas, le minuteur part à l’envoi', async () => {
    expect(await send({ conversation: { type: 'direct', messageLifetimeSeconds: HOUR }, ghosts: [BOB.userId] })).toEqual({
      lifetimeSeconds: HOUR, lifetimeStartedAt: NOW, lifetimeEndsAt: plus(HOUR),
    });
  });

  it('directe : seul dans la conversation, rien à attendre', async () => {
    expect(await send({ conversation: { type: 'direct', messageLifetimeSeconds: HOUR }, participants: [AWA] })).toMatchObject({
      lifetimeStartedAt: NOW,
    });
  });

  it('sans réglage : aucune clé, et aucune lecture des membres', async () => {
    const prisma = fakePrisma({ conversation: { type: 'direct', messageLifetimeSeconds: null } });
    expect(await lifetimeAtSend(prisma as never, { conversationId: 'c1', senderId: AWA.id })).toEqual({});
    expect(prisma.participant.findMany).not.toHaveBeenCalled();
  });

  it('le réglage déjà lu par l’appelant ne se relit pas', async () => {
    const prisma = fakePrisma({});
    const stamp = await lifetimeAtSend(prisma as never, {
      conversationId: 'c1', senderId: AWA.id, now: NOW, conversation: { type: 'public', messageLifetimeSeconds: HOUR },
    });
    expect(stamp).toMatchObject({ lifetimeEndsAt: plus(HOUR) });
    expect(prisma.conversation.findUnique).not.toHaveBeenCalled();
  });
});

describe('startMessageLifetimes', () => {
  const waiting = { id: 'm1', senderId: AWA.id, lifetimeSeconds: HOUR, lifetimeStartedAt: null };
  const receive = async (setup: Setup, message: Record<string, unknown> = waiting) => {
    clearPrivacyPreferencesCache();
    const prisma = fakePrisma({ entries: [{ messageId: 'm1', participantId: BOB.id, deliveredAt: NOW }], ...setup });
    await startMessageLifetimes(prisma as never, { conversationId: 'c1', participantId: BOB.id, messages: [message as never], at: NOW });
    return prisma;
  };

  it('la réception du dernier membre attendu arme l’échéance, une seule fois', async () => {
    expect(startsOf(await receive({}))).toEqual([{ ids: ['m1'], startedAt: NOW, endsAt: plus(HOUR) }]);
  });

  it('la réception d’un fantôme n’arme rien : elle ne se laisse pas déduire', async () => {
    expect(startsOf(await receive({ ghosts: [BOB.userId] }))).toEqual([]);
  });

  it('un autre membre partageant sa réception et n’ayant pas reçu retient le minuteur', async () => {
    const third = { id: 'p-cha', userId: 'u-cha' };
    expect(startsOf(await receive({ participants: [AWA, BOB, third] }))).toEqual([]);
    expect(startsOf(await receive({ participants: [AWA, BOB, third], ghosts: [third.userId] }))).toHaveLength(1);
  });

  it('un minuteur déjà parti, ou un message sans durée, ne coûte aucune requête', async () => {
    for (const message of [{ ...waiting, lifetimeStartedAt: NOW }, { ...waiting, lifetimeSeconds: null }, { id: 'm1', senderId: AWA.id }]) {
      const prisma = await receive({}, message);
      expect(prisma.participant.findMany).not.toHaveBeenCalled();
      expect(startsOf(prisma)).toEqual([]);
    }
  });
});

describe('startLifetimesNobodyAwaits', () => {
  const waiting = [{ id: 'm1', senderId: AWA.id, conversationId: 'c1', lifetimeSeconds: HOUR, lifetimeStartedAt: null, createdAt: plus(-60) }];

  it('le pair devient fantôme : ce qui l’attendait part de la bascule, et vit sa durée entière', async () => {
    const prisma = fakePrisma({ ghosts: [BOB.userId], waiting });
    await startLifetimesNobodyAwaits(prisma as never, BOB.userId, NOW);
    expect(startsOf(prisma)).toEqual([{ ids: ['m1'], startedAt: NOW, endsAt: plus(HOUR) }]);
  });

  it('le pair partage sa réception : rien ne bouge', async () => {
    const prisma = fakePrisma({ waiting });
    await startLifetimesNobodyAwaits(prisma as never, BOB.userId);
    expect(prisma.message.findMany).not.toHaveBeenCalled();
  });
});
