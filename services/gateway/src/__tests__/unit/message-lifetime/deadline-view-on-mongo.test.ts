/**
 * #26334 — en directe, l'échéance dit quand l'autre a reçu : son auteur ne la lit
 * que si la loi des accusés lui montre cette réception. Sur un MongoDB réel.
 *
 * @jest-environment node
 */
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../helpers/mongod-suite';
import { lifetimeDeadlineView } from '../../../services/messaging/lifetimeDeadlineView';
import { clearPrivacyPreferencesCache } from '../../../services/preferences/privacy-cache';
import {
  account, awaiting, conversation, directWorld, failing, fromNow, HOUR, member, message, received, sameBlood, withholdsReceipts, type RealPrisma,
} from './world-on-mongo';

jest.setTimeout(120_000);

const ONE_HOUR = 3600;

describeWithMongod('qui lit l’échéance d’un message, sur un MongoDB réel', () => {
  let mongo: ReplicaSet;
  let prisma: RealPrisma;
  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('message_lifetime_view'));
  });
  afterAll(async () => {
    await prisma?.$disconnect();
    await mongo?.stop();
  });
  beforeEach(async () => {
    clearPrivacyPreferencesCache();
    await prisma.$runCommandRaw({ dropDatabase: 1 });
  });

  type Sent = Awaited<ReturnType<typeof message>>;
  const reads = async (readerParticipantId: string | undefined, sent: Sent, db: RealPrisma = prisma) =>
    (await lifetimeDeadlineView(db as never, { rows: [sent], readerParticipantIds: [readerParticipantId] }))(sent);

  /** Alice a écrit à Bob, qui a reçu : le minuteur court. */
  const receivedInDirect = async () => {
    const world = await directWorld(prisma, ONE_HOUR);
    return { ...world, sent: await message(prisma, world.conv.id, world.a.id, received(ONE_HOUR, fromNow(-60_000))) };
  };

  it('en directe, les deux quand la réception est partagée', async () => {
    const { a, b, sent } = await receivedInDirect();
    expect([await reads(a.id, sent), await reads(b.id, sent)]).toEqual([true, true]);
  });

  it.each([
    ['l’autre retient ses réceptions', (world: { bob: { id: string } }) => withholdsReceipts(prisma, world.bob.id)],
    ['l’auteur retient les siennes, donc n’en reçoit aucune', (world: { alice: { id: string } }) => withholdsReceipts(prisma, world.alice.id)],
  ])('%s : le destinataire seul', async (_case, withhold) => {
    const world = await receivedInDirect();
    await withhold(world as never);
    expect([await reads(world.a.id, world.sent), await reads(world.b.id, world.sent)]).toEqual([false, true]);
  });

  it('du même Sang, un fantôme ne cache rien à l’auteur', async () => {
    const { alice, bob, a, sent } = await receivedInDirect();
    await sameBlood(prisma, alice.id, bob.id);
    await withholdsReceipts(prisma, bob.id);
    expect(await reads(a.id, sent)).toBe(true);
  });

  it('un pair parti garde sa réception pour lui', async () => {
    const { bob, a, b, sent } = await receivedInDirect();
    await withholdsReceipts(prisma, bob.id);
    await prisma.participant.update({ where: { id: b.id }, data: { isActive: false, leftAt: new Date() } });
    expect(await reads(a.id, sent)).toBe(false);
  });

  it.each([
    ['réglages', ['userPreferences', 'userPreference']],
    ['participants', ['participant']],
  ])('%s illisibles : l’auteur ne lit rien, le destinataire lit', async (_what, models) => {
    const { a, b, sent } = await receivedInDirect();
    const broken = failing(prisma, ...models);
    expect([await reads(a.id, sent, broken), await reads(b.id, sent, broken)]).toEqual([false, true]);
  });

  it('en groupe, elle ne dit que l’heure de l’envoi : tout le monde la lit', async () => {
    const [alice, bob] = [await account(prisma), await account(prisma)];
    const conv = await conversation(prisma, { messageLifetimeSeconds: ONE_HOUR });
    const [a, b] = [await member(prisma, conv.id, alice.id), await member(prisma, conv.id, bob.id)];
    await withholdsReceipts(prisma, bob.id);
    const sent = await message(prisma, conv.id, a.id, received(ONE_HOUR, fromNow(-60_000)));
    expect([await reads(a.id, sent), await reads(b.id, sent)]).toEqual([true, true]);
  });

  it('une page mêle les conversations : chacune suit la sienne', async () => {
    const shown = await receivedInDirect();
    const [carol] = [await account(prisma)];
    const other = await conversation(prisma, { type: 'direct', messageLifetimeSeconds: ONE_HOUR });
    const [mine] = [await member(prisma, other.id, shown.alice.id), await member(prisma, other.id, carol.id)];
    await withholdsReceipts(prisma, carol.id);
    const hidden = await message(prisma, other.id, mine.id, received(ONE_HOUR, fromNow(-60_000)));
    const view = await lifetimeDeadlineView(prisma as never, { rows: [shown.sent, hidden], readerParticipantIds: [shown.a.id, mine.id] });
    expect([view(shown.sent), view(hidden)]).toEqual([true, false]);
  });

  it('lecteur inconnu, ou ligne qu’on ne lui a pas donnée : rien', async () => {
    const { b, sent } = await receivedInDirect();
    expect(await reads(undefined, sent)).toBe(false);
    const view = await lifetimeDeadlineView(prisma as never, { rows: [], readerParticipantIds: [b.id] });
    expect(view(sent)).toBe(false);
  });

  it('tant qu’une réception est attendue, aucune requête', async () => {
    const { a, conv } = await directWorld(prisma, ONE_HOUR);
    const sent = await message(prisma, conv.id, a.id, awaiting(ONE_HOUR, fromNow(-HOUR)));
    const untouchable = new Proxy({}, { get: () => { throw new Error('aucune lecture attendue'); } });
    const view = await lifetimeDeadlineView(untouchable as never, { rows: [sent], readerParticipantIds: [a.id] });
    expect(view(sent)).toBe(false);
  });
});
