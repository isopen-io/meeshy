/**
 * #26468 — LES TROIS BALAYAGES DE LA MINUTE NE LISENT QUE CE QUI EST ÉCHU. Vrai MongoDB, les index du
 * dépôt : une passe à vide ne parcourt ni les messages sans échéance ni les reçus sans décompte, et
 * les lignes échues sont exactement les mêmes qu'avant.
 *
 * @jest-environment node
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from '@jest/globals';
import { describeWithMongod, examinedBy, realPrisma, startReplicaSet, type ReplicaSet } from '../../__tests__/helpers/mongod-suite';
import { EphemeralRecipientExpiryService } from '../EphemeralRecipientExpiryService';
import { ExpiredMessagesCleanupService } from '../ExpiredMessagesCleanupService';

type Prisma = ReturnType<typeof realPrisma>;

const NOW = new Date('2026-12-25T12:00:00.000Z');
const PAST = new Date(NOW.getTime() - 60_000);
const FUTURE = new Date(NOW.getTime() + 60_000);
const CONVERSATION = 'cc0000000000000000000001';
const SENDER = 'cc0000000000000000000002';
const QUIET_ROWS = 2_000;
const FEW = 50;

const objectId = (n: number): string => n.toString(16).padStart(24, '0');
const oid = (id: string) => ({ $oid: id });
const date = (value: Date) => ({ $date: value.toISOString() });

const messageDocument = (id: string, extra: Record<string, unknown> = {}) => ({
  _id: oid(id), conversationId: oid(CONVERSATION), senderId: oid(SENDER), content: 'clair', originalLanguage: 'fr', messageType: 'text',
  messageSource: 'user', isEdited: false, isViewOnce: false, viewOnceCount: 0, isBlurred: false, effectFlags: 0, validatedMentions: [],
  createdAt: date(PAST), updatedAt: date(PAST), reactionCount: 0, isEncrypted: false, ...extra,
});

/** Six états possibles d'une échéance : seuls les deux premiers sont dus. */
const statesOf = (field: string, first: number) => [
  { id: objectId(first), due: true, document: { [field]: date(PAST), deletedAt: null } },
  { id: objectId(first + 1), due: true, document: { [field]: date(PAST) } },
  { id: objectId(first + 2), due: false, document: { [field]: date(PAST), deletedAt: date(PAST) } },
  { id: objectId(first + 3), due: false, document: { [field]: date(FUTURE), deletedAt: null } },
  { id: objectId(first + 4), due: false, document: { deletedAt: null } },
  { id: objectId(first + 5), due: false, document: { [field]: null, deletedAt: null } },
];

describeWithMongod('les balayages de la minute', () => {
  let replicaSet: ReplicaSet;
  let prisma: Prisma;

  const insert = (collection: string, documents: readonly object[]) =>
    prisma.$runCommandRaw({ insert: collection, documents: documents as never });
  const empty = (collection: string) => prisma.$runCommandRaw({ delete: collection, deletes: [{ q: {}, limit: 0 }] });
  const messages = () => new ExpiredMessagesCleanupService(prisma, { now: () => NOW, attachmentRemover: { deleteAttachment: async () => undefined } });
  const recipients = () => new EphemeralRecipientExpiryService(prisma, { now: () => NOW });

  beforeAll(async () => {
    replicaSet = await startReplicaSet();
    prisma = realPrisma(replicaSet.url('minute_sweeps'));
    await prisma.$runCommandRaw({
      createIndexes: 'Message',
      indexes: [
        { key: { expiresAt: 1 }, name: 'expiresAt_ephemeral_partial', partialFilterExpression: { expiresAt: { $type: 'date' } } },
        { key: { viewOnceBurnAt: 1 }, name: 'Message_viewOnceBurnAt_idx' },
        { key: { replyToId: 1 }, name: 'Message_replyToId_idx' },
      ],
    });
    await prisma.$runCommandRaw({
      createIndexes: 'MessageStatusEntry',
      indexes: [{ key: { ephemeralExpiresAt: 1, ephemeralExpiredAt: 1 }, name: 'MessageStatusEntry_ephemeralExpiresAt_ephemeralExpiredAt_idx' }],
    });
    await insert('Conversation', [{ _id: oid(CONVERSATION), identifier: 'c', type: 'group', createdAt: date(PAST), updatedAt: date(PAST), lastMessageAt: date(PAST) }]);
    await insert('Participant', [{ _id: oid(SENDER), conversationId: oid(CONVERSATION), type: 'user', displayName: 'a', language: 'fr', role: 'member', isActive: true, joinedAt: date(PAST) }]);
  }, 60_000);

  afterAll(async () => {
    await prisma?.$disconnect();
    await replicaSet?.stop();
  });

  beforeEach(async () => {
    await empty('Message');
    await empty('MessageStatusEntry');
  });

  describe('une passe à vide', () => {
    beforeEach(async () => {
      const quiet = Array.from({ length: QUIET_ROWS }, (_, n) => n);
      await insert('Message', quiet.map((n) => messageDocument(objectId(n + 1), n % 2 === 0 ? { expiresAt: null, viewOnceBurnAt: null } : {})));
      await insert('MessageStatusEntry', quiet.map((n) => ({
        _id: oid(objectId(n + 1)), messageId: oid(objectId(n + 1)), conversationId: oid(CONVERSATION), participantId: oid(SENDER),
        createdAt: date(PAST), updatedAt: date(PAST), ...(n % 2 === 0 ? { ephemeralExpiresAt: null } : {}),
      })));
    });

    it('des messages éphémères ne lit pas les messages sans échéance', async () => {
      const examined = await examinedBy(prisma, () => messages().cleanup(undefined));
      expect(examined.Message ?? 0).toBeLessThan(FEW);
    });

    it('des vues uniques ne lit pas les messages sans échéance de purge', async () => {
      const examined = await examinedBy(prisma, () => messages().purgeViewOnce());
      expect(examined.Message ?? 0).toBeLessThan(FEW);
    });

    it('des décomptes par lecteur ne lit pas les reçus sans décompte', async () => {
      const examined = await examinedBy(prisma, () => recipients().sweep(undefined));
      expect(examined.MessageStatusEntry ?? 0).toBeLessThan(FEW);
    });
  });

  describe('ce qui est échu', () => {
    const idsWhere = async (collection: string, filter: Record<string, unknown>): Promise<string[]> => {
      const { cursor } = await prisma.$runCommandRaw({ find: collection, filter: filter as never, projection: { _id: 1 }, sort: { _id: 1 } }) as unknown as {
        readonly cursor: { readonly firstBatch: ReadonlyArray<{ readonly _id: { readonly $oid: string } }> };
      };
      return cursor.firstBatch.map((row) => row._id.$oid);
    };

    it('est détruit, et lui seul, pour un message éphémère', async () => {
      const states = statesOf('expiresAt', 1);
      await insert('Message', states.map(({ id, document }) => messageDocument(id, { effectFlags: 1, ephemeralDuration: 60, ...document })));

      const { burned } = await messages().cleanup(undefined);

      const due = states.filter((state) => state.due).map((state) => state.id);
      expect(await idsWhere('Message', { content: '' })).toEqual(due);
      expect(burned).toBe(due.length);
    });

    it('part du plus ancien quand la fournée est pleine', async () => {
      const older = new Date(PAST.getTime() - 60_000);
      await insert('Message', [
        messageDocument(objectId(1), { effectFlags: 1, ephemeralDuration: 60, expiresAt: date(PAST) }),
        messageDocument(objectId(2), { effectFlags: 1, ephemeralDuration: 60, expiresAt: date(older) }),
      ]);
      const service = new ExpiredMessagesCleanupService(prisma, { now: () => NOW, batchSize: 1, attachmentRemover: { deleteAttachment: async () => undefined } });

      await service.cleanup(undefined);
      expect(await idsWhere('Message', { content: '' })).toEqual([objectId(2)]);

      await service.cleanup(undefined);
      expect(await idsWhere('Message', { content: '' })).toEqual([objectId(1), objectId(2)]);
    });

    it('est purgé, et lui seul, pour une vue unique', async () => {
      const states = statesOf('viewOnceBurnAt', 1);
      await insert('Message', states.map(({ id, document }) => messageDocument(id, { isViewOnce: true, ...document })));

      await messages().purgeViewOnce();

      expect(await idsWhere('Message', { content: '' })).toEqual(states.filter((state) => state.due).map((state) => state.id));
    });

    it('est annoncé, et lui seul, pour un décompte par lecteur', async () => {
      const states = statesOf('ephemeralExpiresAt', 1).map((state) => ({
        ...state,
        document: { ...state.document, ...('deletedAt' in state.document ? { ephemeralExpiredAt: state.document.deletedAt } : {}), deletedAt: undefined },
      }));
      await insert('MessageStatusEntry', states.map(({ id, document }, n) => ({
        _id: oid(id), messageId: oid(objectId(100 + n)), conversationId: oid(CONVERSATION), participantId: oid(SENDER),
        createdAt: date(PAST), updatedAt: date(PAST), ...JSON.parse(JSON.stringify(document)) as object,
      })));

      const { expired } = await recipients().sweep(undefined);

      const due = states.filter((state) => state.due).map((state) => state.id);
      expect(expired).toBe(due.length);
      expect(await idsWhere('MessageStatusEntry', { ephemeralExpiredAt: date(NOW) })).toEqual(due);
    });
  });
});
