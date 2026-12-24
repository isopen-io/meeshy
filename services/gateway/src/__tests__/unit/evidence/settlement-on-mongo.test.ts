/** @jest-environment node */
/**
 * Ce que devient un message échu (#26336), contre un MongoDB et un disque RÉELS :
 * son contenu quitte la base et le disque, avec ou sans copie scellée, sauf tant
 * qu'un signalement ouvert le vise.
 */
import { lapsedCopyDestroyAfter } from '@meeshy/shared/utils/lapsed-message-retention';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../helpers/mongod-suite';
import { aConversation, aMember, aMessage, anAccount, DAY, fromNow, HOUR, lapsed, type World } from '../message-lifetime/mongo-world';
import { LapsedMessageSettlementService, type SettlementOptions } from '../../../services/evidence/LapsedMessageSettlementService';
import { openCopy, openCopyFile, sealCopy } from '../../../services/evidence/messageVault';
import { anonymizeMessagesOfDeletedAccount } from '../../../services/messaging/anonymizeDeletedAccountMessages';
import { aDepot, anAttachment, layVaultIndexes, readAll, type Depot } from './evidence-world';

jest.setTimeout(120_000);

const SECRET = 'je sais où tu habites';
const KEEPS = { keepsLapsed: true, takesReportEvidence: false };
const DESTROYS = { keepsLapsed: false, takesReportEvidence: false };

describeWithMongod('un message échu quitte la base (#26336)', () => {
  let mongo: ReplicaSet;
  let prisma: World;
  let depot: Depot;

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('settlement'));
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

  const settle = (policy = KEEPS, options: SettlementOptions = {}) =>
    new LapsedMessageSettlementService(prisma as never, { policy: () => policy, ...options }).settle();

  /** La forme que le balayage de la durée de vie laisse : annoncé et retiré au même instant, contenu en place. */
  const announced = (at = fromNow(-HOUR)) => ({ ...lapsed(), lifetimeAnnouncedAt: at, deletedAt: at });

  const aLapsedMessage = async (over: Record<string, unknown> = {}) => {
    const account = await anAccount(prisma);
    const conversation = await aConversation(prisma);
    const sender = await aMember(prisma, conversation.id, account.id, { displayName: 'Awa' });
    const message = await aMessage(prisma, conversation.id, sender.id, {
      ...announced(), content: SECRET, translations: { en: { text: 'I know where you live' } }, ...over,
    });
    return { account, conversation, sender, message };
  };

  const rowOf = (id: string) => prisma.message.findUniqueOrThrow({ where: { id } });
  const copies = () => prisma.sealedMessageCopy.findMany({ orderBy: { createdAt: 'asc' } });
  const aReport = (messageId: string, status = 'pending', over: Record<string, unknown> = {}) =>
    prisma.report.create({ data: { reportedType: 'message', reportedEntityId: messageId, reportType: 'harassment', status, ...over } as never });

  it('sans conservation, texte, traductions, métadonnées et fichiers sont détruits, sans copie', async () => {
    const { message } = await aLapsedMessage({ metadata: { location: { latitude: 48.8, longitude: 2.3 } } });
    await anAttachment(prisma, depot, message.id);

    expect(await settle(DESTROYS)).toMatchObject({ settled: 1, waiting: 0 });
    expect(await rowOf(message.id)).toMatchObject({ content: '', translations: null, metadata: null, encryptedContent: null, encryptionMetadata: null, lifetimeSettledAt: expect.any(Date) });
    expect(await prisma.messageAttachment.count()).toBe(0);
    expect(await depot.served()).toEqual([]);
    expect(await copies()).toEqual([]);
    expect(await depot.kept()).toEqual([]);
  });

  it('avec conservation, la base et le disque sont vidés pareil, et une copie scellée rend tout', async () => {
    const { account, conversation, sender, message } = await aLapsedMessage({ metadata: { location: { latitude: 48.8, longitude: 2.3, name: 'Chez moi' } } });
    await anAttachment(prisma, depot, message.id, { content: 'une photo de menace', caption: 'regarde' });

    expect(await settle()).toMatchObject({ settled: 1 });
    const settled = await rowOf(message.id);
    expect(settled).toMatchObject({ content: '', translations: null, metadata: null, lifetimeSettledAt: expect.any(Date) });
    expect(await depot.served()).toEqual([]);

    const [copy, ...others] = await copies();
    expect(others).toEqual([]);
    expect(copy).toMatchObject({
      messageId: message.id, conversationId: conversation.id, senderParticipantId: sender.id, senderUserId: account.id,
      sentAt: message.createdAt, origin: 'lifetime', reportId: null, proven: true, fileCount: 1,
      destroyAfter: lapsedCopyDestroyAfter(settled.lifetimeAnnouncedAt!),
    });
    expect(openCopy(copy)).toMatchObject({
      content: SECRET, senderName: 'Awa', messageSource: 'user', place: { latitude: 48.8, longitude: 2.3, name: 'Chez moi' },
      files: [{ name: 'photo.jpg', caption: 'regarde', mimeType: 'image/jpeg', kept: true }],
    });
    expect(await readAll((await openCopyFile({ prisma, uploadRoot: depot.root }, copy, 0))!.stream)).toBe('une photo de menace');
  });

  it('la copie dit quand l’assistant a écrit à la place de la personne', async () => {
    await aLapsedMessage({ messageSource: 'agent' });
    await settle();
    expect(openCopy((await copies())[0]).messageSource).toBe('agent');
  });

  describe('ce que le message a écrit ailleurs que dans sa ligne part avec lui', () => {
    const aLink = (conversationId: string, token: string, over: Record<string, unknown> = {}) => prisma.trackingLink.create({
      data: {
        token, conversationId, originalUrl: `https://exemple.test/${token}`, shortUrl: `https://meeshy.test/l/${token}`,
        clicks: { create: { ipAddress: '203.0.113.7', country: 'FR' } }, ...over,
      } as never,
    });
    const linksLeft = async () => (await prisma.trackingLink.findMany({ orderBy: { token: 'asc' } })).map(({ token }) => token);

    it('son sondage et les votes ; la copie garde la question et les choix, jamais les votants', async () => {
      const { conversation, sender, message } = await aLapsedMessage({ messageType: 'poll', content: 'On se voit quand ?' });
      await prisma.poll.create({
        data: {
          conversationId: conversation.id, messageId: message.id, creatorParticipantId: sender.id, question: 'On se voit quand ?',
          options: [{ id: 'a', text: 'ce soir' }, { id: 'b', text: 'jamais' }], votes: { create: { participantId: sender.id, optionIds: ['a'] } },
        },
      });

      expect(await settle()).toMatchObject({ settled: 1 });
      expect([await prisma.poll.count(), await prisma.pollVote.count()]).toEqual([0, 0]);
      const copy = openCopy((await copies())[0]);
      expect(copy.poll).toEqual({ question: 'On se voit quand ?', options: ['ce soir', 'jamais'] });
      expect(JSON.stringify(copy)).not.toContain(sender.id);
    });

    it('les adresses que lui seul portait, avec qui les a ouvertes ; la copie rend l’adresse écrite', async () => {
      const { conversation, message } = await aLapsedMessage({
        content: 'viens voir m+chevron1 et https://exemple.test/brute001',
        metadata: { trackingLinks: [{ url: 'https://exemple.test/brute001', token: 'brute001' }] },
      });
      await aLink(conversation.id, 'chevron1', { messageId: message.id });
      await aLink(conversation.id, 'brute001');

      expect(await settle()).toMatchObject({ settled: 1 });
      expect(await linksLeft()).toEqual([]);
      expect(await prisma.trackingLinkClick.count()).toBe(0);
      expect(openCopy((await copies())[0]).content).toBe('viens voir <https://exemple.test/chevron1> et https://exemple.test/brute001');
    });

    it('sauf celles qu’un autre message porte encore, celles d’une autre conversation, celles d’un contenu partagé et celles que leur auteur a nommées', async () => {
      const { conversation, sender } = await aLapsedMessage({ content: 'm+vivant01 m+ailleurs m+partage1 m+nommee01 m+orphelin' });
      const elsewhere = await aConversation(prisma);
      await aMessage(prisma, conversation.id, sender.id, { content: 'encore m+vivant01' });
      await aLink(conversation.id, 'vivant01');
      await aLink(elsewhere.id, 'ailleurs');
      await aLink(conversation.id, 'partage1', { targetType: 'POST', targetId: 'f'.repeat(24) });
      await aLink(conversation.id, 'nommee01', { name: 'Ma boutique' });
      await aLink(conversation.id, 'orphelin');

      expect(await settle(DESTROYS)).toMatchObject({ settled: 1 });
      expect(await linksLeft()).toEqual(['ailleurs', 'nommee01', 'partage1', 'vivant01']);
      expect(await prisma.trackingLinkClick.count()).toBe(4);
    });

    it('un lien court qu’une copie transférée ailleurs montre encore reste ouvert, même quand un autre message qui le portait s’en va', async () => {
      const { conversation, sender, message } = await aLapsedMessage({
        content: 'm+transfere https://exemple.test/brute002',
        metadata: { trackingLinks: [{ url: 'https://exemple.test/brute002', token: 'brute002' }] },
      });
      await aLink(conversation.id, 'transfere', { messageId: message.id });
      await aLink(conversation.id, 'brute002');
      const elsewhere = await aConversation(prisma);
      const forwarder = await aMember(prisma, elsewhere.id, (await anAccount(prisma)).id);
      await aMessage(prisma, elsewhere.id, forwarder.id, { content: 'm+transfere', forwardedFromId: message.id, forwardedFromConversationId: conversation.id });

      expect(await settle(DESTROYS)).toMatchObject({ settled: 1 });
      expect(await linksLeft()).toEqual(['transfere']);
      await aMessage(prisma, conversation.id, sender.id, { ...announced(), content: 'encore m+transfere' });
      expect(await settle(DESTROYS)).toMatchObject({ settled: 1 });
      expect(await prisma.trackingLink.findUniqueOrThrow({ where: { token: 'transfere' } })).toMatchObject({ isActive: true, totalClicks: 0 });
      expect(await prisma.trackingLinkClick.count()).toBe(1);
    });

    it('une adresse que deux messages échus portent part avec le second', async () => {
      const { conversation, sender } = await aLapsedMessage({ content: 'm+deuxfois' });
      await aMessage(prisma, conversation.id, sender.id, { ...announced(), content: 'm+deuxfois' });
      await aLink(conversation.id, 'deuxfois');
      expect(await settle(DESTROYS)).toMatchObject({ settled: 2 });
      expect(await linksLeft()).toEqual([]);
    });
  });

  describe('le compte de l’auteur', () => {
    const endAccount = async (userId: string, status = 'GRACE_PERIOD_EXPIRED') => {
      await prisma.user.update({ where: { id: userId }, data: { isActive: false, deletedAt: new Date() } });
      await prisma.accountDeletionRequest.create({ data: { userId, status, confirmTokenHash: `c-${userId}`, cancelTokenHash: `a-${userId}` } as never });
    };

    it.each(['GRACE_PERIOD_EXPIRED', 'COMPLETED'])('supprimé par la personne (%s), il ne laisse aucune copie', async (status) => {
      const { account, message } = await aLapsedMessage();
      await endAccount(account.id, status);
      expect(await settle()).toMatchObject({ settled: 1 });
      expect((await rowOf(message.id)).content).toBe('');
      expect(await copies()).toEqual([]);
    });

    it('supprimé pendant que sa copie se fait, il n’en laisse pas davantage', async () => {
      const { account, message } = await aLapsedMessage({ content: '', isEncrypted: true, encryptionMode: 'server', encryptedContent: 'c2NlbGzDqQ==', encryptionMetadata: { keyId: 'k', iv: 'aXY=', authTag: 'dGFn' } });
      const openAtRest = async () => {
        await endAccount(account.id);
        return SECRET;
      };
      expect(await settle(KEEPS, { keyring: { openAtRest } })).toMatchObject({ settled: 1 });
      expect((await rowOf(message.id)).encryptedContent).toBeNull();
      expect(await copies()).toEqual([]);
      expect(await depot.kept()).toEqual([]);
    });

    it.each([
      ['fermé par la modération', { isActive: false, deletedAt: new Date(), deletedBy: 'b'.repeat(24) }, null],
      ['dont la suppression attend encore', {}, 'CONFIRMED'],
      ['rendu à la personne', { isActive: true, deletedAt: null }, 'CANCELLED'],
    ])('%s, il n’emporte aucune preuve', async (_, user, status) => {
      const { account } = await aLapsedMessage();
      if (status) await endAccount(account.id, status);
      await prisma.user.update({ where: { id: account.id }, data: user });
      expect(await settle()).toMatchObject({ settled: 1 });
      expect(await copies()).toHaveLength(1);
    });

    it('sa purge emporte les copies de ses messages échus, fichiers compris, et rien d’autre', async () => {
      const { account, message } = await aLapsedMessage();
      await anAttachment(prisma, depot, message.id);
      const other = await aLapsedMessage({ content: 'un autre auteur' });
      await settle();
      expect(await copies()).toHaveLength(2);

      await endAccount(account.id);
      await anonymizeMessagesOfDeletedAccount(prisma as never, account.id, { uploadRoot: depot.root }, undefined);
      expect((await copies()).map(({ messageId }) => messageId)).toEqual([other.message.id]);
      expect(await depot.kept()).toEqual([]);
    });
  });

  it('une seconde passe n’y revient pas', async () => {
    await aLapsedMessage();
    await settle();
    expect(await settle()).toMatchObject({ settled: 0, waiting: 0 });
    expect(await copies()).toHaveLength(1);
  });

  it('un message qui n’est pas annoncé, ou encore lisible, ne bouge pas', async () => {
    const { conversation, sender } = await aLapsedMessage();
    const pending = await aMessage(prisma, conversation.id, sender.id, { ...lapsed(), content: SECRET });
    const flame = await aMessage(prisma, conversation.id, sender.id, { ...lapsed(), content: SECRET, lifetimeAnnouncedAt: fromNow(-HOUR), expiresAt: fromNow(HOUR) });

    expect(await settle()).toMatchObject({ settled: 1 });
    expect((await rowOf(pending.id)).content).toBe(SECRET);
    expect((await rowOf(flame.id)).content).toBe(SECRET);
  });

  describe('un signalement ouvert le retient', () => {
    it.each(['pending', 'under_review'])('« %s » : rien n’est détruit, dans les deux réglages', async (status) => {
      const { message } = await aLapsedMessage();
      await anAttachment(prisma, depot, message.id);
      await aReport(message.id, status);

      for (const policy of [DESTROYS, KEEPS]) {
        expect(await settle(policy)).toMatchObject({ settled: 0, waiting: 1 });
        expect(await rowOf(message.id)).toMatchObject({ content: SECRET, lifetimeSettledAt: null });
        expect(await depot.served()).toHaveLength(1);
      }
    });

    it('traité, il ne retient plus rien ; celui d’un autre contenu non plus', async () => {
      const { message } = await aLapsedMessage();
      await aReport(message.id, 'resolved', { resolvedAt: new Date() });
      await prisma.report.create({ data: { reportedType: 'user', reportedEntityId: message.id, reportType: 'spam' } });

      expect(await settle(DESTROYS)).toMatchObject({ settled: 1, waiting: 0 });
      expect((await rowOf(message.id)).content).toBe('');
    });

    it('déposé pendant que la copie se fait, il retient encore le message', async () => {
      const { message } = await aLapsedMessage({ content: '', isEncrypted: true, encryptionMode: 'server', encryptedContent: 'c2NlbGzDqQ==', encryptionMetadata: { keyId: 'k', iv: 'aXY=', authTag: 'dGFn' } });
      const keyring = { openAtRest: async () => { await aReport(message.id); return SECRET; } };
      expect(await settle(KEEPS, { keyring })).toMatchObject({ settled: 0, waiting: 1 });
      expect(await rowOf(message.id)).toMatchObject({ encryptedContent: 'c2NlbGzDqQ==', lifetimeSettledAt: null });
    });

    it('une page pleine de messages retenus ne cache pas les suivants', async () => {
      const { conversation, sender, message } = await aLapsedMessage();
      const second = await aMessage(prisma, conversation.id, sender.id, { ...announced(), content: SECRET });
      const third = await aMessage(prisma, conversation.id, sender.id, { ...announced(), content: SECRET });
      await aReport(message.id);
      await aReport(second.id);

      expect(await settle(DESTROYS, { batchSize: 2 })).toMatchObject({ settled: 1, waiting: 2 });
      expect((await rowOf(third.id)).content).toBe('');
    });
  });

  describe('ne laisse aucune copie, conservation allumée', () => {
    it.each([
      ['une flamme', { ephemeralDuration: 30 }],
      ['une vue unique', { isViewOnce: true }],
      ['un message chiffré de bout en bout', { isEncrypted: true, encryptionMode: 'e2ee', content: '[Encrypted]', encryptedContent: 'chiffré' }],
      ['une ligne du système', { messageSource: 'system', messageType: 'system' }],
      ['un message retiré autrement que par sa durée', { deletedAt: fromNow(-2 * HOUR) }],
      ['un message échu depuis plus de treize mois', { lifetimeAnnouncedAt: fromNow(-400 * DAY), deletedAt: fromNow(-400 * DAY) }],
    ])('%s', async (_, over) => {
      const at = fromNow(-HOUR);
      const { message } = await aLapsedMessage({ lifetimeAnnouncedAt: at, deletedAt: at, ...over });
      await anAttachment(prisma, depot, message.id);

      expect(await settle()).toMatchObject({ settled: 1 });
      expect(await rowOf(message.id)).toMatchObject({ content: '', encryptedContent: null });
      expect(await depot.served()).toEqual([]);
      expect(await copies()).toEqual([]);
    });

    it('un fichier à vue unique, même dans un message ordinaire', async () => {
      const { message } = await aLapsedMessage();
      await anAttachment(prisma, depot, message.id, { isViewOnce: true });
      await settle();
      expect(await copies()).toEqual([]);
      expect(await depot.served()).toEqual([]);
    });
  });

  describe('un message que le serveur garde scellé au repos', () => {
    const atRest = {
      content: '', isEncrypted: true, encryptionMode: 'server', encryptedContent: 'c2NlbGzDqQ==',
      encryptionMetadata: { keyId: 'k', iv: 'aXY=', authTag: 'dGFn' },
    };

    it('laisse une copie de son clair', async () => {
      await aLapsedMessage(atRest);
      await settle(KEEPS, { keyring: { openAtRest: async () => SECRET } });
      expect(openCopy((await copies())[0]).content).toBe(SECRET);
    });

    it('qu’aucune clé n’ouvre : rien n’est détruit et la passe suivante réessaie', async () => {
      const { message } = await aLapsedMessage(atRest);
      const mute = { keyring: { openAtRest: async () => { throw new Error('clé absente'); } } };
      expect(await settle(KEEPS, mute)).toMatchObject({ settled: 0, waiting: 1 });
      expect(await rowOf(message.id)).toMatchObject({ encryptedContent: atRest.encryptedContent, lifetimeSettledAt: null });
      expect(await settle(DESTROYS, mute)).toMatchObject({ settled: 1 });
    });
  });

  it('un fichier trop gros pour une copie n’en a pas, et la copie le dit', async () => {
    const { message } = await aLapsedMessage();
    await anAttachment(prisma, depot, message.id, { content: 'x'.repeat(50) });
    await settle(KEEPS, { maxFileBytes: 40 });
    expect(openCopy((await copies())[0]).files).toEqual([expect.objectContaining({ kept: false, size: 50 })]);
    expect(await depot.served()).toEqual([]);
  });

  it('un fichier déjà absent du disque n’empêche ni la copie ni la fin', async () => {
    const { message } = await aLapsedMessage();
    await anAttachment(prisma, depot, message.id, { key: '2026/12/aaaaaaaaaaaaaaaaaaaaaaaa/disparu.jpg' });
    expect(await settle()).toMatchObject({ settled: 1 });
    expect(openCopy((await copies())[0])).toMatchObject({ content: SECRET, files: [{ kept: false }] });
  });

  it('un fichier qu’un autre message porte encore reste servi', async () => {
    const { conversation, sender, message } = await aLapsedMessage();
    const { filePath } = await anAttachment(prisma, depot, message.id);
    const forwarded = await aMessage(prisma, conversation.id, sender.id, { content: 'transféré' });
    await anAttachment(prisma, depot, forwarded.id, { key: filePath });

    await settle();
    expect(await depot.served()).toEqual([filePath]);
    expect(await prisma.messageAttachment.count({ where: { messageId: forwarded.id } })).toBe(1);
  });

  it('un fichier qui résiste : le texte part tout de suite, la fin attend, et la copie n’est faite qu’une fois', async () => {
    const { message } = await aLapsedMessage();
    await anAttachment(prisma, depot, message.id, { content: 'une photo de menace' });
    const stubborn = { deleteAttachment: async () => { throw new Error('EBUSY'); } };

    expect(await settle(KEEPS, { attachmentRemover: stubborn })).toMatchObject({ settled: 0, waiting: 1 });
    expect(await rowOf(message.id)).toMatchObject({ content: '', lifetimeSettledAt: null });
    expect(await prisma.messageAttachment.findFirst()).toMatchObject({ originalName: '', caption: null });

    expect(await settle()).toMatchObject({ settled: 1, waiting: 0 });
    expect(await copies()).toHaveLength(1);
    expect(openCopy((await copies())[0])).toMatchObject({ content: SECRET, files: [{ name: 'photo.jpg', kept: true }] });
    expect(await depot.served()).toEqual([]);
  });

  it('un reste vidé ne devient pas une copie vide quand la conservation s’allume entre deux passes', async () => {
    const { message } = await aLapsedMessage();
    await anAttachment(prisma, depot, message.id);
    await settle(DESTROYS, { attachmentRemover: { deleteAttachment: async () => { throw new Error('EBUSY'); } } });
    expect(await settle(KEEPS)).toMatchObject({ settled: 1 });
    expect(await copies()).toEqual([]);
  });

  it('sans clé de scellement, la conservation ne détruit rien', async () => {
    const { message } = await aLapsedMessage();
    await anAttachment(prisma, depot, message.id);
    delete process.env.SECRETS_AT_REST_KEY;

    expect(await settle()).toMatchObject({ settled: 0, waiting: 1 });
    expect((await rowOf(message.id)).content).toBe(SECRET);
    expect(await depot.served()).toHaveLength(1);
  });

  it('deux passerelles au même instant : une copie, entière', async () => {
    const { message } = await aLapsedMessage();
    await anAttachment(prisma, depot, message.id, { content: 'une photo de menace' });
    await Promise.all([settle(), settle(), settle()]);

    const [copy, ...others] = await copies();
    expect(others).toEqual([]);
    expect(await readAll((await openCopyFile({ prisma, uploadRoot: depot.root }, copy, 0))!.stream)).toBe('une photo de menace');
    expect(await rowOf(message.id)).toMatchObject({ content: '', lifetimeSettledAt: expect.any(Date) });
    expect(await depot.kept()).toHaveLength(1);
  });

  describe('la fin des copies', () => {
    const aKeptCopy = (over: { readonly origin: 'lifetime' | 'report'; readonly reportId: string | null; readonly destroyAfter: Date | null }) =>
      sealCopy({ prisma, uploadRoot: depot.root }, {
        messageId: 'b'.repeat(24), conversationId: 'c'.repeat(24), senderParticipantId: 'd'.repeat(24), senderUserId: null, sentAt: fromNow(-DAY), proven: true,
        body: { content: SECRET, language: 'fr', messageType: 'text', messageSource: 'user', senderName: null, place: null, sticker: null, poll: null }, files: [], ...over,
      });

    it('une copie part à sa date', async () => {
      await aKeptCopy({ origin: 'lifetime', reportId: null, destroyAfter: fromNow(-HOUR) });
      expect(await settle()).toMatchObject({ destroyed: 1 });
      expect(await copies()).toEqual([]);
    });

    it('celle d’un signalement suit son signalement : ouvert, clos, rouvert, supprimé', async () => {
      const report = await prisma.report.create({ data: { reportedType: 'user', reportedEntityId: 'e'.repeat(24), reportType: 'harassment' } });
      await aKeptCopy({ origin: 'report', reportId: report.id, destroyAfter: null });
      const deadline = async () => (await copies())[0]?.destroyAfter ?? null;

      await settle();
      expect(await deadline()).toBeNull();

      const decidedAt = new Date('2026-12-01T10:00:00.000Z');
      await prisma.report.update({ where: { id: report.id }, data: { status: 'resolved', resolvedAt: decidedAt } });
      await settle();
      expect(await deadline()).toEqual(new Date('2027-06-01T10:00:00.000Z'));

      await prisma.report.update({ where: { id: report.id }, data: { status: 'under_review', resolvedAt: null } });
      await settle();
      expect(await deadline()).toBeNull();

      await prisma.report.delete({ where: { id: report.id } });
      await settle();
      expect(await copies()).toHaveLength(1);
      await settle(KEEPS, { now: () => fromNow(2 * HOUR) });
      expect(await copies()).toEqual([]);
    });
  });

  it('une passe ne se superpose pas à elle-même', async () => {
    await aLapsedMessage();
    const service = new LapsedMessageSettlementService(prisma as never, { policy: () => KEEPS });
    const [first, second] = await Promise.all([service.settle(), service.settle()]);
    expect([first.settled, second.settled].sort()).toEqual([0, 1]);
  });
});
