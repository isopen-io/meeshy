/**
 * #26356 — la vie du fichier d'un FOND de conversation, sur un MongoDB et un disque RÉELS.
 *
 * « Meeshy le supprime » est une phrase des conditions d'utilisation : elle se prouve en
 * regardant le disque, pas un appel. Et seul un vrai serveur dit ce que devient une clé
 * absente dans une requête, ou si un index partiel sert.
 *
 * @jest-environment node
 */
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import sharp from 'sharp';
import { describeWithMongod, plansDuring, realPrisma, startReplicaSet, type ReplicaSet } from '../../../__tests__/helpers/mongod-suite';
import { photo } from '../../../__tests__/helpers/background-file-world';
import { aConversation, aMember, aMessage, anAccount, DAY, fromNow, type World } from '../../../__tests__/unit/message-lifetime/mongo-world';
import { purgeObsoleteConversations } from '../../../jobs/obsolete-conversation-purge';
import { BACKGROUND_FILE_INDEX } from '../../../migrations/named/conversation-background-file-index';
import { AttachmentService } from '../../attachments';
import { MaintenanceService } from '../../MaintenanceService';
import { purgeMediaOfDeletedAccount } from '../../purgeDeletedAccountMedia';
import { backgroundFileIds } from '../backgroundFileLife';
import { refuseBackgroundFile } from '../backgroundMediaGuard';

jest.setTimeout(120_000);

const DATABASE = 'conversation_backgrounds';
const NO_MEDIA = { deleteFile: async () => undefined } as never;

describeWithMongod('le fichier d’un fond de conversation, sur un MongoDB et un disque réels', () => {
  let mongo: ReplicaSet;
  let prisma: World;
  let uploadRoot: string;
  let attachments: AttachmentService;

  beforeAll(async () => {
    uploadRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'fonds-'));
    process.env.UPLOAD_PATH = uploadRoot;
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url(DATABASE));
    attachments = new AttachmentService(prisma as never);
  });
  beforeEach(async () => {
    await fs.rm(uploadRoot, { recursive: true, force: true });
    await fs.mkdir(uploadRoot);
    await prisma.$runCommandRaw({ dropDatabase: 1 });
    await prisma.$runCommandRaw({ createIndexes: 'MessageAttachment', indexes: [{ ...BACKGROUND_FILE_INDEX }] });
  });
  afterAll(async () => {
    await prisma?.$disconnect();
    await mongo?.stop();
    await fs.rm(uploadRoot, { recursive: true, force: true });
  });

  const onDisk = async (): Promise<readonly string[]> => {
    const entries = await fs.readdir(uploadRoot, { recursive: true, withFileTypes: true });
    return entries.filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name)).sort();
  };

  type Upload = { readonly id: string; readonly files: readonly string[] };

  /** Le vrai chemin d'envoi : l'original, sa vignette et ses variantes, tels qu'il les écrit. */
  const upload = async (userId: string): Promise<Upload> => {
    const before = new Set(await onDisk());
    const buffer = await sharp({ create: { width: 1300, height: 900, channels: 3, background: '#4a7' } }).jpeg().toBuffer();
    const { id } = await attachments.uploadFile({ buffer, filename: 'plage.jpg', mimeType: 'image/jpeg', size: buffer.length }, userId);
    return { id, files: (await onDisk()).filter((file) => !before.has(file)) };
  };

  const place = async () => {
    const [ada, bob] = [await anAccount(prisma), await anAccount(prisma)];
    const conversation = await aConversation(prisma);
    const seats = [await aMember(prisma, conversation.id, ada.id), await aMember(prisma, conversation.id, bob.id)];
    return { ada, bob, conversation, seats };
  };

  /** Envoyé puis choisi : mesuré, marqué par la garde, comme par les deux routes. */
  const background = async (userId: string, conversationId: string): Promise<Upload> => {
    const file = await upload(userId);
    const refusal = await refuseBackgroundFile(prisma as never, {
      userId, conversationId, background: { kind: 'photo', attachmentId: file.id, veil: 0.3, blur: 0 }, use: { kind: 'shared', current: null },
    });
    expect(refusal).toBeNull();
    return file;
  };

  const setShared = (conversationId: string, file: Upload | null) =>
    prisma.conversation.update({ where: { id: conversationId }, data: { sharedBackground: file && photo(file.id) } });
  const setPersonal = (userId: string, conversationId: string, file: Upload) =>
    prisma.userConversationPreferences.upsert({
      where: { userId_conversationId: { userId, conversationId } },
      create: { userId, conversationId, appearance: photo(file.id) },
      update: { appearance: photo(file.id) },
    });

  const pieces = async () => (await prisma.messageAttachment.findMany({ select: { id: true }, orderBy: { id: 'asc' } })).map(({ id }) => id);
  const only = async (kept: readonly Upload[]) => {
    expect(await pieces()).toEqual(kept.map(({ id }) => id).sort());
    expect(await onDisk()).toEqual(kept.flatMap(({ files }) => files).sort());
  };

  /** Le ménage d'une nuit, sur des envois faits l'avant-veille. */
  const night = async () => {
    await prisma.messageAttachment.updateMany({ data: { createdAt: fromNow(-2 * DAY) } });
    const service = new MaintenanceService(prisma as never, attachments);
    await (service as unknown as { cleanupOrphanedAttachments: () => Promise<void> }).cleanupOrphanedAttachments();
  };

  it('le ménage de la nuit efface du disque ce qui n’est plus le fond de personne, et rien d’autre', async () => {
    const { ada, bob, conversation } = await place();
    const former = await background(ada.id, conversation.id);
    const shared = await background(bob.id, conversation.id);
    const tried = await background(ada.id, conversation.id);
    const mine = await background(ada.id, conversation.id);
    const abandoned = await upload(bob.id);
    for (const { files } of [former, shared, tried, mine, abandoned]) expect(files.length).toBeGreaterThan(2);
    for (const file of [former, shared]) await setShared(conversation.id, file);
    for (const file of [tried, mine]) await setPersonal(ada.id, conversation.id, file);

    await night();
    await only([shared, mine]);

    await setShared(conversation.id, null);
    await night();
    await only([mine]);
  });

  it('une conversation détruite emporte les fichiers de tous ses fonds, et ceux d’aucune autre', async () => {
    const { ada, bob, conversation, seats } = await place();
    const elsewhere = await place();
    const former = await background(ada.id, conversation.id);
    const shared = await background(ada.id, conversation.id);
    const personal = await background(bob.id, conversation.id);
    const kept = await background(elsewhere.ada.id, elsewhere.conversation.id);
    const sent = await background(ada.id, conversation.id);
    const message = await aMessage(prisma, elsewhere.conversation.id, elsewhere.seats[0].id);
    await prisma.messageAttachment.update({ where: { id: sent.id }, data: { messageId: message.id } });
    await aMessage(prisma, conversation.id, seats[0].id);
    for (const file of [former, shared]) await setShared(conversation.id, file);
    await setPersonal(bob.id, conversation.id, personal);
    await setShared(elsewhere.conversation.id, kept);
    await prisma.conversation.update({ where: { id: conversation.id }, data: { isActive: false, closedAt: fromNow(-3 * DAY), deletedAt: fromNow(-3 * DAY), purgeAfter: fromNow(-DAY) } });

    expect(await purgeObsoleteConversations(prisma as never, { apply: true, attachmentRemover: attachments })).toMatchObject({ purged: 1, failed: 0 });
    await only([kept, sent]);
    expect(await prisma.conversation.findUnique({ where: { id: conversation.id }, select: { sharedBackground: true, purgeAfter: true } })).toEqual({ sharedBackground: null, purgeAfter: null });
  });

  it('un compte supprimé emporte les fichiers de ses fonds, même celui que tous voyaient', async () => {
    const { ada, bob, conversation } = await place();
    const shared = await background(ada.id, conversation.id);
    const personal = await background(ada.id, conversation.id);
    const kept = await background(bob.id, conversation.id);
    await setShared(conversation.id, shared);
    await setPersonal(ada.id, conversation.id, personal);
    await setPersonal(bob.id, conversation.id, kept);

    await purgeMediaOfDeletedAccount(prisma as never, attachments, NO_MEDIA, ada.id);
    await only([kept]);
  });

  it('les fonds d’une conversation se trouvent par leur index, qui ne porte qu’eux, même à côté de celui des messages', async () => {
    await prisma.$runCommandRaw({ createIndexes: 'MessageAttachment', indexes: [{ key: { messageId: 1 }, name: 'MessageAttachment_messageId_idx' }] });
    const { ada, conversation } = await place();
    const elsewhere = await place();
    const found = [await background(ada.id, conversation.id), await background(ada.id, conversation.id)];
    await background(elsewhere.ada.id, elsewhere.conversation.id);
    const oid = (id: string) => ({ $oid: id });
    await prisma.$runCommandRaw({
      insert: 'MessageAttachment',
      documents: Array.from({ length: 200 }, (_, n) => ({ filePath: `ordinaire-${n}`, uploadedBy: ada.id, messageId: n % 2 ? null : oid('507f1f77bcf86cd799439e01'), ...(n % 3 ? {} : { wallpaperConversationId: null }) })),
    });

    const ids: string[] = [];
    const [reading] = await plansDuring(prisma, `${DATABASE}.MessageAttachment`, async () => {
      ids.push(...(await backgroundFileIds(prisma as never, { conversationId: conversation.id, take: 50 })));
    });
    expect(ids.sort()).toEqual(found.map(({ id }) => id).sort());
    expect(reading).toMatchObject({ planSummary: 'IXSCAN { wallpaperConversationId: 1 }', docsExamined: 2 });
    const { keysPerIndex } = (await prisma.$runCommandRaw({ validate: 'MessageAttachment' })) as { readonly keysPerIndex?: Record<string, number> };
    expect(keysPerIndex?.[BACKGROUND_FILE_INDEX.name]).toBe(3);
  });
});
