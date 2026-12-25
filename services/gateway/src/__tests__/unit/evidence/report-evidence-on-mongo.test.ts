/** @jest-environment node */
/**
 * Les messages joints à un signalement (#26336, #19351), contre un MongoDB et un
 * disque RÉELS : ce que la personne a lu, et qui parle d'elle ou de qui elle
 * signale. Le reste est laissé de côté sans rien dire, et le signalement tient.
 */
import type { ReportAttachmentRequest } from '@meeshy/shared/types/report';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../helpers/mongod-suite';
import { LapsedMessageSettlementService } from '../../../services/evidence/LapsedMessageSettlementService';
import { openCopy, openCopyFile } from '../../../services/evidence/messageVault';
import { attachToReport, EVIDENCE_LIMITS, type EvidenceDesk } from '../../../services/evidence/reportEvidence';
import { aConversation, aMember, aMessage, anAccount, DAY, fromNow, HOUR, lapsed, MINUTE, type World } from '../message-lifetime/mongo-world';
import { aDepot, anAttachment, layVaultIndexes, readAll, type Depot } from './evidence-world';

jest.setTimeout(120_000);

const UNKNOWN = '000000000000000000000001';
const AT_REST = { content: '', isEncrypted: true, encryptionMode: 'server', encryptedContent: 'c2NlbGzDqQ==', encryptionMetadata: { keyId: 'k', iv: 'aXY=', authTag: 'dGFn' } };
const END_TO_END = { content: '[Encrypted]', isEncrypted: true, encryptionMode: 'e2ee', encryptedContent: 'chiffré' };
const WEEK_S = 7 * 24 * 3600;

type Who = 'victim' | 'harasser' | 'bystander';

describeWithMongod('joindre des messages à un signalement', () => {
  let mongo: ReplicaSet;
  let prisma: World;
  let depot: Depot;

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('report_evidence'));
  });
  afterAll(async () => {
    await prisma?.$disconnect();
    await mongo?.stop();
  });
  beforeEach(async () => {
    await prisma.$runCommandRaw({ dropDatabase: 1 });
    await layVaultIndexes(prisma);
    depot = await aDepot();
  });
  afterEach(() => depot.discard());

  const people = async () => {
    const [victim, harasser, bystander] = await Promise.all([anAccount(prisma), anAccount(prisma), anAccount(prisma)]);
    return { victim, harasser, bystander };
  };

  /** Une conversation à trois, et ce que chacun y écrit. */
  const aThread = async (accounts: Awaited<ReturnType<typeof people>>, { seat = {}, conversation: over = {} }: { seat?: Record<string, unknown>; conversation?: Record<string, unknown> } = {}) => {
    const conversation = await aConversation(prisma, over);
    const seats = {
      victim: await aMember(prisma, conversation.id, accounts.victim.id, { displayName: 'Awa', ...seat }),
      harasser: await aMember(prisma, conversation.id, accounts.harasser.id, { displayName: 'Karl' }),
      bystander: await aMember(prisma, conversation.id, accounts.bystander.id, { displayName: 'Lou' }),
    };
    const says = (who: Who, content: string, written: Record<string, unknown> = {}) =>
      aMessage(prisma, conversation.id, seats[who].id, { content, createdAt: fromNow(-HOUR), ...written });
    return { conversation, seats, says };
  };

  const settled = (keepsLapsed = true) => new LapsedMessageSettlementService(prisma as never, { policy: () => ({ keepsLapsed, takesReportEvidence: true }) }).settle();
  const announced = (minutesAgo = 60) => {
    const at = fromNow(-minutesAgo * MINUTE);
    return { ...lapsed(), lifetimeAnnouncedAt: at, deletedAt: at };
  };

  const aReport = (reporterId: string, reportedType: string, reportedEntityId: string) =>
    prisma.report.create({ data: { reporterId, reportedType, reportedEntityId, reportType: 'harassment', status: 'pending' } });

  type Report = Awaited<ReturnType<typeof aReport>>;
  const attach = (report: Report, attachments: ReportAttachmentRequest = {}, desk: Partial<EvidenceDesk> = {}) =>
    attachToReport(
      {
        prisma: prisma as never,
        keyring: { openAtRest: async () => { throw new Error('clé absente'); } },
        uploadRoot: depot.root,
        budget: { copy: async () => true, file: async () => true },
        ...desk,
      },
      { report, reader: { kind: 'user', userId: report.reporterId! }, attachments },
    );

  const copiesOf = (reportId: string) => prisma.sealedMessageCopy.findMany({ where: { reportId }, orderBy: { sentAt: 'desc' } });
  const textsOf = async (reportId: string) => (await copiesOf(reportId)).map((copy) => openCopy(copy).content);

  describe('ce qui est gardé', () => {
    it('chaque message choisi laisse une copie prouvée : texte, auteur, date, fichiers', async () => {
      const accounts = await people();
      const { conversation, seats, says } = await aThread(accounts);
      const threat = await says('harasser', 'je sais où tu habites');
      await anAttachment(prisma, depot, threat.id, { content: 'une photo de menace', caption: 'regarde' });
      const answer = await says('victim', 'arrête');
      const report = await aReport(accounts.victim.id, 'user', accounts.harasser.id);

      expect(await attach(report, { attachedMessageIds: [threat.id, answer.id, threat.id] })).toBe(2);

      const copy = (await copiesOf(report.id)).find(({ messageId }) => messageId === threat.id)!;
      expect(copy).toMatchObject({
        conversationId: conversation.id, senderParticipantId: seats.harasser.id, senderUserId: accounts.harasser.id,
        sentAt: threat.createdAt, origin: 'report', reportId: report.id, proven: true, destroyAfter: null, fileCount: 1,
      });
      expect(openCopy(copy)).toMatchObject({ content: 'je sais où tu habites', senderName: 'Karl', messageSource: 'user', files: [{ name: 'photo.jpg', caption: 'regarde', kept: true }] });
      expect(await readAll((await openCopyFile({ prisma, uploadRoot: depot.root }, copy, 0))!.stream)).toBe('une photo de menace');
      expect(await depot.served()).toHaveLength(1);
    });

    it('le message signalé est gardé sans qu’on le demande, et son auteur peut le supprimer ensuite', async () => {
      const accounts = await people();
      const { says } = await aThread(accounts);
      const threat = await says('harasser', 'je sais où tu habites');
      const report = await aReport(accounts.victim.id, 'message', threat.id);

      expect(await attach(report)).toBe(1);
      await prisma.message.update({ where: { id: threat.id }, data: { content: '', deletedAt: new Date() } });
      expect(await textsOf(report.id)).toEqual(['je sais où tu habites']);
    });

    it('un message parti à sa fin se joint depuis sa copie, fichier compris ; les deux copies vivent leur vie', async () => {
      const accounts = await people();
      const { says } = await aThread(accounts);
      const threat = await says('harasser', 'je sais où tu habites', announced());
      await anAttachment(prisma, depot, threat.id, { content: 'une photo de menace' });
      await settled();
      const report = await aReport(accounts.victim.id, 'user', accounts.harasser.id);

      expect(await attach(report, { attachedMessageIds: [threat.id] })).toBe(1);
      const [copy] = await copiesOf(report.id);
      expect(copy).toMatchObject({ proven: true, destroyAfter: null, sentAt: threat.createdAt });
      expect(await readAll((await openCopyFile({ prisma, uploadRoot: depot.root }, copy, 0))!.stream)).toBe('une photo de menace');
      expect((await prisma.sealedMessageCopy.findMany({ where: { origin: 'lifetime' } })).map(({ destroyAfter }) => destroyAfter)).toEqual([expect.any(Date)]);
    });

    it('échu mais pas encore vidé, il se joint aussi', async () => {
      const accounts = await people();
      const { says } = await aThread(accounts);
      const [swept, unswept] = [await says('harasser', 'balayé', announced()), await says('harasser', 'pas encore', lapsed())];
      const report = await aReport(accounts.victim.id, 'user', accounts.harasser.id);

      expect(await attach(report, { attachedMessageIds: [swept.id, unswept.id] })).toBe(2);
      expect((await textsOf(report.id)).sort()).toEqual(['balayé', 'pas encore']);
    });

    it('vidé pendant qu’on le recopie, il se joint depuis la copie qu’il vient de laisser', async () => {
      const accounts = await people();
      const { says } = await aThread(accounts);
      const threat = await says('harasser', '', { ...AT_REST, ...announced() });
      const report = await aReport(accounts.victim.id, 'user', accounts.harasser.id);
      const openAtRest = async (): Promise<string> => {
        await new LapsedMessageSettlementService(prisma as never, {
          policy: () => ({ keepsLapsed: true, takesReportEvidence: true }), keyring: { openAtRest: async () => 'je sais où tu habites' },
        }).settle();
        throw new Error('la ligne vient d’être vidée');
      };

      expect(await attach(report, { attachedMessageIds: [threat.id] }, { keyring: { openAtRest } })).toBe(1);
      expect(await textsOf(report.id)).toEqual(['je sais où tu habites']);
    });

    it('un texte recopié d’un message de bout en bout est gardé comme déclaré ; ce que Meeshy lit garde sa version', async () => {
      const accounts = await people();
      const { seats, says } = await aThread(accounts);
      const [sealed, readable] = [await says('harasser', '', END_TO_END), await says('harasser', 'ce qui a été écrit')];
      const report = await aReport(accounts.victim.id, 'user', accounts.harasser.id);

      expect(await attach(report, { declaredMessages: [{ messageId: sealed.id, text: 'ce que j’ai lu' }, { messageId: readable.id, text: 'autre chose' }] })).toBe(2);
      const copies = new Map((await copiesOf(report.id)).map((copy) => [copy.messageId, copy]));
      expect(copies.get(sealed.id)).toMatchObject({ proven: false, senderParticipantId: seats.harasser.id, sentAt: sealed.createdAt });
      expect(openCopy(copies.get(sealed.id)!)).toMatchObject({ content: 'ce que j’ai lu', files: [] });
      expect(copies.get(readable.id)).toMatchObject({ proven: true });
      expect(openCopy(copies.get(readable.id)!).content).toBe('ce qui a été écrit');
    });

    it('dans les 48 h d’une conversation rendue obsolète, ses messages se joignent encore', async () => {
      const accounts = await people();
      const at = fromNow(-10 * MINUTE);
      const { says, conversation } = await aThread(accounts, { conversation: { isActive: false, closedAt: at, deletedAt: at, purgeAfter: fromNow(2 * DAY) } });
      const threat = await says('harasser', 'je sais où tu habites', { deletedAt: at });
      const report = await aReport(accounts.victim.id, 'user', accounts.harasser.id);

      expect(await attach(report, { attachedPeriod: { conversationId: conversation.id, seconds: WEEK_S } })).toBe(1);
      expect(await textsOf(report.id)).toEqual([(await prisma.message.findUniqueOrThrow({ where: { id: threat.id } })).content]);
    });

    it('un invité joint ce qu’il a lu dans sa conversation', async () => {
      const accounts = await people();
      const { conversation, says } = await aThread(accounts);
      const guest = await aMember(prisma, conversation.id, null);
      const threat = await says('harasser', 'je sais où tu habites');
      const elsewhere = await (await aThread(accounts)).says('harasser', 'ailleurs');
      const report = await prisma.report.create({ data: { reportedType: 'user', reportedEntityId: accounts.harasser.id, reportType: 'harassment' } });

      const count = await attachToReport(
        { prisma: prisma as never, keyring: { openAtRest: async () => '' }, uploadRoot: depot.root, budget: { copy: async () => true, file: async () => true } },
        { report, reader: { kind: 'anonymous', participantId: guest.id }, attachments: { attachedMessageIds: [threat.id, elsewhere.id] } },
      );
      expect(count).toBe(1);
      expect(await textsOf(report.id)).toEqual(['je sais où tu habites']);
    });
  });

  describe('ce qui est laissé de côté, sans rien dire et sans rien perdre du reste', () => {
    type Case = (accounts: Awaited<ReturnType<typeof people>>, thread: Awaited<ReturnType<typeof aThread>>) => Promise<string>;
    const CASES: ReadonlyArray<readonly [string, Case]> = [
      ['un identifiant inconnu', async () => UNKNOWN],
      ['une conversation où l’on n’a jamais été', async (accounts) => {
        const conversation = await aConversation(prisma);
        const sender = await aMember(prisma, conversation.id, accounts.harasser.id);
        return (await aMessage(prisma, conversation.id, sender.id)).id;
      }],
      ['le sien, là où la personne signalée n’a jamais été', async (accounts) => {
        const conversation = await aConversation(prisma);
        const seat = await aMember(prisma, conversation.id, accounts.victim.id);
        return (await aMessage(prisma, conversation.id, seat.id)).id;
      }],
      ['écrit après son départ', async (accounts) => (await (await aThread(accounts, { seat: { isActive: false, leftAt: fromNow(-2 * HOUR) } })).says('harasser', 'après')).id],
      ['un message d’une autre personne que les deux concernées', async (_, { says }) => (await says('bystander', 'moi je passais')).id],
      ['supprimé par son auteur', async (_, { says }) => (await says('harasser', 'effacé', { deletedAt: fromNow(-MINUTE) })).id],
      ['parti à sa fin sans laisser de copie', async (_, { says }) => {
        const gone = await says('harasser', 'disparu', announced());
        await settled(false);
        return gone.id;
      }],
      ['à vue unique', async (_, { says }) => (await says('harasser', 'une fois', { isViewOnce: true })).id],
      ['éphémère', async (_, { says }) => (await says('harasser', 'flamme', { ephemeralDuration: 30 })).id],
      ['chiffré de bout en bout, sans texte recopié', async (_, { says }) => (await says('harasser', '', END_TO_END)).id],
      ['une ligne du système', async (_, { says }) => (await says('harasser', 'Karl est arrivé', { messageSource: 'system', messageType: 'system' })).id],
      ['qu’aucune clé n’ouvre à cet instant', async (_, { says }) => (await says('harasser', '', AT_REST)).id],
    ];

    it.each(CASES)('%s', async (_label, make) => {
      const accounts = await people();
      const thread = await aThread(accounts);
      const refused = await make(accounts, thread);
      const chosen = await thread.says('harasser', 'je sais où tu habites');
      const report = await aReport(accounts.victim.id, 'user', accounts.harasser.id);

      expect(await attach(report, { attachedMessageIds: [refused, chosen.id] })).toBe(1);
      expect(await textsOf(report.id)).toEqual(['je sais où tu habites']);
    });

    it.each([
      ['a supprimé', { deletedAt: fromNow(-MINUTE) }],
      ['a envoyé en éphémère', { ephemeralDuration: 30 }],
    ])('un texte recopié ne fait pas revenir ce que son auteur %s', async (_what, over) => {
      const accounts = await people();
      const { says } = await aThread(accounts);
      const gone = await says('harasser', '', { ...END_TO_END, ...over });
      const report = await aReport(accounts.victim.id, 'user', accounts.harasser.id);

      expect(await attach(report, { declaredMessages: [{ messageId: gone.id, text: 'ce que j’ai lu' }] })).toBe(0);
    });

    it('un message ou une conversation signalés ne prennent rien d’une autre conversation', async () => {
      const accounts = await people();
      const [here, elsewhere] = [await aThread(accounts), await aThread(accounts)];
      const [threat, other] = [await here.says('harasser', 'ici'), await elsewhere.says('harasser', 'ailleurs')];
      const attachments = { attachedMessageIds: [other.id], attachedPeriod: { conversationId: elsewhere.conversation.id, seconds: WEEK_S } };
      const [onMessage, onConversation] = [
        await aReport(accounts.victim.id, 'message', threat.id),
        await aReport(accounts.victim.id, 'conversation', here.conversation.id),
      ];

      expect(await attach(onMessage, attachments)).toBe(1);
      expect(await attach(onConversation, attachments)).toBe(0);
      expect(await textsOf(onMessage.id)).toEqual(['ici']);
    });

    it('une publication signalée ne prend aucun message', async () => {
      const accounts = await people();
      const { says } = await aThread(accounts);
      const threat = await says('harasser', 'je sais où tu habites');
      const report = await aReport(accounts.victim.id, 'post', UNKNOWN);

      expect(await attach(report, { attachedMessageIds: [threat.id] })).toBe(0);
    });
  });

  describe('une période', () => {
    it('prend ce que les deux personnes se sont écrit, disparu compris, et rien d’avant', async () => {
      const accounts = await people();
      const { conversation, says } = await aThread(accounts);
      await says('harasser', 'disparu', announced());
      await settled();
      await says('harasser', 'à peine disparu', { ...announced(1), createdAt: fromNow(-10 * MINUTE) });
      await says('harasser', 'hier', { createdAt: fromNow(-DAY) });
      await says('victim', 'arrête', { createdAt: fromNow(-DAY + MINUTE) });
      await says('bystander', 'moi je passais');
      await says('harasser', 'le mois dernier', { createdAt: fromNow(-30 * DAY) });
      const report = await aReport(accounts.victim.id, 'user', accounts.harasser.id);

      expect(await attach(report, { attachedPeriod: { conversationId: conversation.id, seconds: WEEK_S } })).toBe(4);
      expect(await textsOf(report.id)).toEqual(['à peine disparu', 'disparu', 'arrête', 'hier']);
    });

    it('d’une conversation signalée, elle prend tout le monde', async () => {
      const accounts = await people();
      const { conversation, says } = await aThread(accounts);
      await says('harasser', 'un', { createdAt: fromNow(-3 * HOUR) });
      await says('bystander', 'deux', { createdAt: fromNow(-2 * HOUR) });
      const report = await aReport(accounts.victim.id, 'conversation', conversation.id);

      expect(await attach(report, { attachedPeriod: { conversationId: conversation.id, seconds: WEEK_S } })).toBe(2);
      expect(await textsOf(report.id)).toEqual(['deux', 'un']);
    });

    it('s’arrête au départ de la personne', async () => {
      const accounts = await people();
      const { conversation, says } = await aThread(accounts, { seat: { isActive: false, leftAt: fromNow(-2 * HOUR) } });
      await says('harasser', 'lu', { createdAt: fromNow(-3 * HOUR) });
      await says('harasser', 'après son départ', { createdAt: fromNow(-HOUR) });
      const report = await aReport(accounts.victim.id, 'user', accounts.harasser.id);

      expect(await attach(report, { attachedPeriod: { conversationId: conversation.id, seconds: WEEK_S } })).toBe(1);
      expect(await textsOf(report.id)).toEqual(['lu']);
    });

    it('au-delà de deux cents, garde les plus récents des deux personnes, quoi qu’on ait écrit autour', async () => {
      const accounts = await people();
      const { conversation, seats } = await aThread(accounts);
      const manyLines = (length: number, written: (index: number) => Record<string, unknown>) => prisma.message.createMany({
        data: Array.from({ length }, (_, index) => ({ conversationId: conversation.id, deletedAt: null, ...written(index) })) as never,
      });
      const minutesAgo = (minutes: number) => ({ senderId: seats.harasser.id, content: `n${minutes}`, createdAt: fromNow(-minutes * MINUTE) });
      await manyLines(150, (index) => minutesAgo(2 * index + 1));
      await manyLines(150, (index) => ({ ...announced(1), ...minutesAgo(2 * index + 2) }));
      await manyLines(200, () => ({ senderId: seats.bystander.id, content: 'bavardage', createdAt: fromNow(-MINUTE / 2) }));
      await manyLines(200, () => ({ senderId: seats.harasser.id, content: 'appel manqué', messageSource: 'system', createdAt: fromNow(-MINUTE / 2) }));
      const report = await aReport(accounts.victim.id, 'user', accounts.harasser.id);

      expect(await attach(report, { attachedPeriod: { conversationId: conversation.id, seconds: WEEK_S } })).toBe(200);
      const texts = await textsOf(report.id);
      expect([texts[0], texts[1], texts[199], texts.length]).toEqual(['n1', 'n2', 'n200', 200]);
    });
  });

  describe('ce qui borne', () => {
    it('le même envoi rejoué rend le même compte et n’écrit rien de plus ; un second envoi ajoute', async () => {
      const accounts = await people();
      const { says } = await aThread(accounts);
      const [first, second] = [await says('harasser', 'un'), await says('harasser', 'deux')];
      const report = await aReport(accounts.victim.id, 'user', accounts.harasser.id);
      const spent: number[] = [];
      const budget = { copy: async () => { spent.push(1); return true; }, file: async () => true };

      expect(await attach(report, { attachedMessageIds: [first.id] }, { budget })).toBe(1);
      expect(await attach(report, { attachedMessageIds: [first.id] }, { budget })).toBe(1);
      expect(spent).toHaveLength(1);
      expect(await attach(report, { attachedMessageIds: [first.id, second.id] }, { budget })).toBe(2);
      expect(await copiesOf(report.id)).toHaveLength(2);
    });

    it('un signalement plein n’en prend plus', async () => {
      const accounts = await people();
      const { conversation, seats, says } = await aThread(accounts);
      const report = await aReport(accounts.victim.id, 'user', accounts.harasser.id);
      await prisma.sealedMessageCopy.createMany({
        data: Array.from({ length: EVIDENCE_LIMITS.copiesPerReport - 1 }, (_, index) => ({
          messageId: (index + 1).toString(16).padStart(24, '0'), conversationId: conversation.id, senderParticipantId: seats.harasser.id,
          sentAt: new Date(), origin: 'report', reportId: report.id, payload: 'x',
        })),
      });
      const [first, second] = [await says('harasser', 'le dernier'), await says('harasser', 'un de trop')];

      expect(await attach(report, { attachedMessageIds: [first.id, second.id] })).toBe(1);
      expect(await prisma.sealedMessageCopy.count({ where: { reportId: report.id } })).toBe(EVIDENCE_LIMITS.copiesPerReport);
    });

    it('un fichier au-delà du budget n’est pas gardé : le texte l’est, et la copie le dit', async () => {
      const accounts = await people();
      const { says } = await aThread(accounts);
      const threat = await says('harasser', 'je sais où tu habites');
      await anAttachment(prisma, depot, threat.id, { content: 'une photo de menace' });
      const report = await aReport(accounts.victim.id, 'user', accounts.harasser.id);

      expect(await attach(report, { attachedMessageIds: [threat.id] }, { budget: { copy: async () => true, file: async () => false } })).toBe(1);
      expect(openCopy((await copiesOf(report.id))[0])).toMatchObject({ content: 'je sais où tu habites', files: [{ name: 'photo.jpg', kept: false }] });
      expect(await depot.kept()).toEqual([]);
    });

    it('un envoi ne garde pas plus de fichiers que sa part', async () => {
      const accounts = await people();
      const { says } = await aThread(accounts);
      const [first, second] = [await says('harasser', 'un'), await says('harasser', 'deux')];
      await anAttachment(prisma, depot, first.id, { content: 'x'.repeat(60) });
      await anAttachment(prisma, depot, second.id, { content: 'x'.repeat(60) });
      const report = await aReport(accounts.victim.id, 'user', accounts.harasser.id);

      expect(await attach(report, { attachedMessageIds: [first.id, second.id] }, { fileBytesPerRequest: 100 })).toBe(2);
      const kept = new Map((await copiesOf(report.id)).map((copy) => [copy.messageId, openCopy(copy).files.map((file) => file.kept)]));
      expect([kept.get(first.id), kept.get(second.id)]).toEqual([[true], [false]]);
    });

    it('le budget de copies épuisé, le reste n’est pas joint', async () => {
      const accounts = await people();
      const { says } = await aThread(accounts);
      const [first, second] = [await says('harasser', 'un'), await says('harasser', 'deux')];
      const report = await aReport(accounts.victim.id, 'user', accounts.harasser.id);
      const left = [true, false];

      expect(await attach(report, { attachedMessageIds: [first.id, second.id] }, { budget: { copy: async () => left.shift() ?? false, file: async () => true } })).toBe(1);
      expect(await textsOf(report.id)).toEqual(['un']);
    });
  });
});
