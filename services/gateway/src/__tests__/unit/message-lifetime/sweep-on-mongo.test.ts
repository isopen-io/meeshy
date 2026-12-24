/**
 * #26334 — le balayage des durées de vie sur un MongoDB RÉEL.
 *
 * Un double évalue un `where`, il ne dit pas si un index sert. Prisma envoie
 * ses filtres sous `$expr`, qui ne prend JAMAIS un index partiel (mesuré sur
 * 8.0.40) : le balayage relirait tous les messages de la base chaque minute.
 *
 * @jest-environment node
 */
import { describeWithMongod, plansDuring, realPrisma, startReplicaSet, type ReplicaSet } from '../../helpers/mongod-suite';
import { MESSAGE_LIFETIME_INDEX } from '../../../migrations/named/message-lifetime-indexes';
import { MessageLifetimeSweepService } from '../../../services/MessageLifetimeSweepService';

jest.setTimeout(120_000);

const NOW = new Date('2026-12-24T10:00:00.000Z');
const DATABASE = 'message_lifetime_sweep';
const oid = (n: number) => n.toString(16).padStart(24, '0');
const minutes = (n: number) => new Date(NOW.getTime() + n * 60_000);
const ORDINARY = 300;
const KEPT = 80;
const DELETED = 40;

describeWithMongod('le balayage des durées de vie, sur un MongoDB réel', () => {
  let mongo: ReplicaSet;
  let prisma: ReturnType<typeof realPrisma>;

  /** Une ligne telle que la base la porte : une clé absente RESTE absente. */
  const stored = (id: number, over: Record<string, unknown> = {}) => ({
    _id: { $oid: oid(id) }, conversationId: { $oid: oid(1) }, senderId: { $oid: oid(2) }, content: `m${id}`, originalLanguage: 'fr',
    messageType: 'text', messageSource: 'user', createdAt: { $date: minutes(-id).toISOString() }, updatedAt: { $date: NOW.toISOString() }, ...over,
  });
  const at = (value: Date) => ({ $date: value.toISOString() });

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url(DATABASE));
    await prisma.$runCommandRaw({ createIndexes: 'Message', indexes: [{ ...MESSAGE_LIFETIME_INDEX }] });
    await prisma.$runCommandRaw({
      insert: 'Message',
      documents: [
        ...Array.from({ length: ORDINARY }, (_, n) => stored(1_000 + n)),
        ...Array.from({ length: KEPT }, (_, n) => stored(2_000 + n, { lifetimeEndsAt: at(minutes(-n - 1)), lifetimeAnnouncedAt: at(NOW), deletedAt: at(NOW) })),
        ...Array.from({ length: DELETED }, (_, n) => stored(2_500 + n, { lifetimeEndsAt: at(minutes(-n - 1)), deletedAt: at(minutes(-n - 30)) })),
        stored(3_000, { lifetimeEndsAt: at(minutes(1)) }),
        stored(3_001, { lifetimeEndsAt: null }),
        stored(4_000, { lifetimeEndsAt: at(minutes(-1)) }),
        stored(4_001, { lifetimeEndsAt: at(NOW), lifetimeAnnouncedAt: null, deletedAt: null }),
      ],
    });
  });
  afterAll(async () => {
    await prisma?.$disconnect();
    await mongo?.stop();
  });

  const announced = async () =>
    (await prisma.message.findMany({ where: { lifetimeAnnouncedAt: NOW, id: { gte: oid(3_000) } }, select: { id: true, content: true, deletedAt: true }, orderBy: { id: 'asc' } }));

  it('ne lit que ce qu’il doit annoncer : ni le fil, ni les échus conservés, ni les messages supprimés', async () => {
    const service = new MessageLifetimeSweepService(prisma, { now: () => NOW });
    const [reading] = await plansDuring(prisma, `${DATABASE}.Message`, async () => {
      expect(await service.sweep(undefined)).toEqual({ announced: 2 });
    });
    expect(reading).toMatchObject({ planSummary: 'IXSCAN { lifetimeEndsAt: 1 }', docsExamined: 2 });
    expect(reading?.keysExamined).toBeLessThanOrEqual(3);
  });

  it('annonce l’échu dont la clé d’annonce est absente comme celui où elle est nulle, et garde le contenu', async () => {
    expect(await announced()).toEqual([
      { id: oid(4_000), content: 'm4000', deletedAt: NOW },
      { id: oid(4_001), content: 'm4001', deletedAt: NOW },
    ]);
  });

  it('« échu et conservé » se lit d’une seule écriture : les deux dates, égales — jamais sur une suppression voulue', async () => {
    const deleted = await prisma.message.findMany({ where: { id: { gte: oid(2_500), lt: oid(3_000) } }, select: { lifetimeAnnouncedAt: true, deletedAt: true } });
    expect(deleted).toHaveLength(DELETED);
    expect(deleted.every((row) => row.deletedAt !== null && row.lifetimeAnnouncedAt === null)).toBe(true);
  });

  it('une seconde passe n’annonce plus rien', async () => {
    expect(await new MessageLifetimeSweepService(prisma, { now: () => NOW }).sweep(undefined)).toEqual({ announced: 0 });
  });
});
