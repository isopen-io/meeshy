/**
 * LES LECTURES NATIVES D'UNE RECHERCHE, SUR UN MONGODB RÉEL (#26911).
 *
 * Une lecture native ne fait que DÉSIGNER des messages ; la relecture gardée par
 * Prisma décide seule. Deux choses se prouvent donc ici : la portée native est
 * celle de Prisma, ligne pour ligne, et ce qu'elle désigne ne fait dépendre ni
 * la page, ni son curseur, ni le nombre de lectures d'un message protégé.
 *
 * @jest-environment node
 */
import { it, expect, beforeAll, afterAll, jest } from '@jest/globals';
import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import { MESSAGE_EFFECT_FLAGS } from '@meeshy/shared/types/message-effect-flags';
import { describeWithMongod, startReplicaSet, type ReplicaSet } from '../../helpers/mongod-suite';
import { createGatewayPrisma } from '../../../utils/gateway-prisma';
import { keysetBeforeClause } from '../../../utils/keyset-cursor';
import { applyHistoryFloor } from '../../../services/historyFloor';
import { applyPersonalHistoryHiding, NO_PERSONAL_HIDING } from '../../../services/personalHistoryFilter';
import { withoutCaptureNotices } from '../../../services/messaging/captureNoticeVisibility';
import { onlyDiscoverable } from '../../../services/messaging/searchExitLaw';
import { aliveForReader } from '../../../services/messaging/searchVisibleRows';
import { nativeFilterOf } from '../../../services/messaging/nativeMessageFilter';
import { resolveSearchMessageIds } from '../../../routes/conversations/messages-list-views';
import { searchMessagesForReader } from '../../../services/search/globalMessageSearch';

jest.mock('@meeshy/shared/prisma/client', () => jest.requireActual('../../../../../../packages/shared/prisma/client'));

jest.setTimeout(120_000);

const id = (family: number, n: number): string => `${family.toString(16).padStart(4, '0')}${n.toString(16).padStart(20, '0')}`;
const at = (n: number): Date => new Date(Date.parse('2026-12-01T00:00:00.000Z') + n * 1000);
const rank = (messageId: string): number => Number.parseInt(messageId.slice(4), 16);
const AUTHOR = id(3, 1);
const { EPHEMERAL, EPHEMERAL_AFTER_READ, VIEW_ONCE, BLURRED, CONFETTI, SHAKE } = MESSAGE_EFFECT_FLAGS;

describeWithMongod('les lectures natives d’une recherche', () => {
  const configured = process.env.DATABASE_URL;
  let mongo: ReplicaSet;
  let prisma: PrismaClient;

  const reader = async (n: number): Promise<{ readonly thread: string; readonly userId: string; readonly seat: string }> => {
    const [thread, userId, seat] = [id(2, n), id(4, n), id(5, n)];
    await prisma.user.create({ data: { id: userId, username: `lecteur${n}`, referralCode: `L${n}`, displayName: 'Lecteur', firstName: 'L', lastName: 'L', email: `l${n}@exemple.test`, password: 'x', systemLanguage: 'fr', regionalLanguage: 'fr' } as never });
    await prisma.conversation.create({ data: { id: thread, identifier: `fil-${n}`, type: 'group', title: `Fil ${n}` } });
    await prisma.participant.create({ data: { id: seat, conversationId: thread, userId, type: 'user', displayName: 'Lecteur', role: 'member', permissions: {}, joinedAt: at(-1000) } as never });
    return { thread, userId, seat };
  };

  const write = async (family: number, thread: string, rows: readonly object[]): Promise<void> => {
    await prisma.message.createMany({ data: rows.map((row, n) => ({
      id: id(family, n), conversationId: thread, senderId: AUTHOR, originalLanguage: 'fr', deletedAt: null, createdAt: at(n), content: 'rien', ...row,
    })) as never });
  };

  const attach = async (messageId: string, over: object): Promise<void> => {
    await prisma.messageAttachment.create({ data: {
      messageId, fileName: 'f', originalName: 'f', mimeType: 'audio/m4a', fileSize: 1, filePath: `p-${messageId}`, fileUrl: `u-${messageId}`, uploadedBy: AUTHOR, ...over,
    } as never });
  };

  /** Le même client, qui compte ce qui part vers la base. */
  const counted = () => {
    const operations: string[] = [];
    const client = prisma.$extends({ query: { $allModels: { $allOperations: ({ model, operation, args, query }) => { operations.push(`${model}.${operation}`); return query(args); } } } });
    return { client: client as unknown as PrismaClient, operations };
  };

  const inThread = (client: PrismaClient, { thread, seat }: { readonly thread: string; readonly seat: string }, term: string, wanted = 21, base: Prisma.MessageWhereInput = {}) =>
    resolveSearchMessageIds(client, {
      conversationId: thread, base: { conversationId: thread, deletedAt: null, ...base }, hiding: NO_PERSONAL_HIDING, served: aliveForReader(client, seat), term, wanted,
    });

  beforeAll(async () => {
    mongo = await startReplicaSet();
    process.env.DATABASE_URL = mongo.url('recherche-native');
    prisma = createGatewayPrisma();
    await prisma.participant.create({ data: { id: AUTHOR, conversationId: id(2, 99), type: 'user', displayName: 'Autrice', role: 'member', permissions: {}, joinedAt: at(-1000) } as never });
  });

  afterAll(async () => {
    await prisma?.$disconnect();
    await mongo?.stop();
    if (configured === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = configured;
  });

  it('la portée native garde exactement les lignes que garde Prisma, champ présent, nul ou absent', async () => {
    const [one, other] = [id(2, 90), id(2, 91)];
    const shapes: readonly object[] = [
      {}, { deletedAt: at(1) }, { isViewOnce: true }, { isBlurred: true }, { effectFlags: VIEW_ONCE }, { effectFlags: EPHEMERAL | CONFETTI }, { effectFlags: CONFETTI },
      { ephemeralDuration: 30 }, { ephemeralDuration: null }, { expiresAt: at(1) }, { expiresAt: null },
      { messageSource: 'system', messageType: 'system' }, { messageSource: 'system', messageType: 'system', expiresAt: at(9) }, { messageSource: 'system', expiresAt: at(9) },
      { encryptionMode: null }, { encryptionMode: 'server', isEncrypted: true }, { encryptionMode: 'server', translations: { fr: { text: 'x' } } }, { encryptionMode: 'server' }, { encryptionMode: 'hybrid', isEncrypted: true }, { encryptionMode: 'e2ee', isEncrypted: true },
      { translations: { fr: { text: 'x' } } }, { createdAt: at(5) }, { createdAt: at(5) },
    ];
    await write(90, one, shapes);
    await write(91, other, shapes);
    // Des colonnes que Prisma remplit toujours, absentes d'une ligne ancienne.
    await prisma.$runCommandRaw({ update: 'Message', updates: [{ q: { _id: { $oid: id(91, 0) } }, u: { $unset: { deletedAt: 1 } } }, { q: { _id: { $oid: id(91, 1) } }, u: { $unset: { effectFlags: 1 } } }, { q: { _id: { $oid: id(91, 2) } }, u: { $unset: { isViewOnce: 1 } } }] });

    const threads = { conversationId: { in: [one, other] }, deletedAt: null };
    const scopes: ReadonlyArray<readonly [string, Prisma.MessageWhereInput]> = [
      ['un fil', { conversationId: one, deletedAt: null }],
      ['plusieurs fils', threads],
      ['la loi de sortie', onlyDiscoverable(threads)],
      ['les avis de capture', withoutCaptureNotices({ ...threads })],
      ['un plancher', applyHistoryFloor({ ...threads }, at(6))],
      ['un masquage personnel', applyPersonalHistoryHiding(threads, { clearHistoryBefore: at(3), hiddenMessageIds: [id(90, 4), id(91, 7)] })],
      ['un curseur au milieu d’un instant', { AND: [threads, keysetBeforeClause({ createdAt: at(5).toISOString(), id: id(90, 22) })] }],
      ['une clause par fil', { deletedAt: null, AND: [{ OR: [{ conversationId: { in: [one] } }, applyHistoryFloor({ conversationId: other }, at(4))] }] }],
      ['ce qui s’ouvre', { AND: [threads, { encryptionMode: { in: ['server', 'hybrid'] }, OR: [{ isEncrypted: true }, { translations: { not: { equals: null } } }] }] }],
      ['ce qui est en clair', { AND: [threads, { OR: [{ encryptionMode: { isSet: false } }, { encryptionMode: null }], translations: { not: { equals: null } } }] }],
      ['une négation', { AND: [threads, { NOT: { isViewOnce: true } }] }],
      ['deux négations', { AND: [threads, { NOT: [{ isViewOnce: true }, { encryptionMode: 'e2ee' }] }] }],
      ['une négation de valeur', { AND: [threads, { encryptionMode: { not: 'server' } }] }],
    ];
    for (const [name, where] of scopes) {
      const [kept, designated] = await Promise.all([
        prisma.message.findMany({ where, select: { id: true } }),
        prisma.message.aggregateRaw({ pipeline: [{ $match: nativeFilterOf(where) ?? { refused: name } }, { $project: { _id: 1 } }] }) as unknown as Promise<ReadonlyArray<{ readonly _id: { readonly $oid: string } }>>,
      ]);
      expect({ name, ids: designated.map((row) => row._id.$oid).sort() }).toEqual({ name, ids: kept.map((row) => row.id).sort() });
      expect(kept.length).toBeGreaterThan(0);
    }
  });

  it('laisse à Prisma ce qu’elle ne sait pas dire', () => {
    const untold: readonly Prisma.MessageWhereInput[] = [
      { attachments: { some: { isEncrypted: false } } }, { content: 'mot' }, { NOT: { isViewOnce: true, encryptionMode: 'e2ee' } }, { NOT: { expiresAt: { isSet: true } } },
      { expiresAt: { lt: at(1) } }, { OR: [] }, { encryptionMode: { in: ['server', null as never] } }, { AND: [{ deletedAt: null }, { sender: { is: {} } }] },
    ];
    expect(untold.map(nativeFilterOf)).toEqual(untold.map(() => null));
  });

  it('ne lit pas « tout » dans un OU dont une branche ne dit rien : Prisma, lui, n’en rend rien', async () => {
    const thread = id(2, 92);
    await write(92, thread, [{}, {}]);
    const silent: readonly Prisma.MessageWhereInput[] = [{}, { AND: [] }, { NOT: [] }, { isViewOnce: undefined }, { AND: [{}] }, { AND: [{ AND: [] }, { NOT: [] }] }];
    const scopes = silent.map((branch): Prisma.MessageWhereInput => ({ conversationId: thread, OR: [branch] }));
    expect(await Promise.all(scopes.map((where) => prisma.message.count({ where })))).toEqual(silent.map(() => 0));
    expect(scopes.map(nativeFilterOf)).toEqual(silent.map(() => null));
    expect(nativeFilterOf({ OR: [{ conversationId: thread }, {}] })).toBeNull();
  });

  it('un message protégé qui porte le mot ne change ni la page, ni son curseur, ni ce qui est lu, dans le fil comme depuis la liste', async () => {
    const protections = [
      { isViewOnce: true }, { effectFlags: VIEW_ONCE }, { ephemeralDuration: 30 }, { expiresAt: at(1) }, { effectFlags: EPHEMERAL }, { effectFlags: EPHEMERAL_AFTER_READ | BLURRED },
      { effectFlags: EPHEMERAL | CONFETTI | SHAKE },
    ];
    const world = async (n: number, word: string) => {
      const who = await reader(n);
      await write(100 + n, who.thread, [
        { content: 'groseille au fond' }, { content: 'groseille au milieu' }, { content: 'groseille en haut' },
        ...protections.flatMap((protection) => [{ content: word, ...protection }, { translations: { fr: { text: word } }, ...protection }, { encryptionMode: 'server', translations: { fr: { text: word } }, ...protection }, { ...protection }]),
      ]);
      const pieces = protections.map((_, k) => id(100 + n, 3 + k * 4 + 3));
      await Promise.all(pieces.map((messageId) => attach(messageId, { originalName: `${word}.m4a`, transcription: { text: word, language: 'fr' } })));
      return who;
    };
    const [silent, speaking] = [await world(1, 'cerise'), await world(2, 'groseille')];

    const thread = async (who: typeof silent) => {
      const { client, operations } = counted();
      const { ids, stoppedAt } = await inThread(client, who, 'groseille', 2);
      return { ids: ids.map(rank), stoppedAt, operations: [...operations].sort() };
    };
    expect(await thread(speaking)).toEqual(await thread(silent));
    expect((await thread(silent)).ids).toEqual([2, 1]);

    const list = async ({ userId }: typeof silent, limit: number, protectionCaps: boolean) => {
      const { client, operations } = counted();
      const page = await searchMessagesForReader(client, { userId, languages: ['fr'], query: 'groseille', limit, protectionCaps });
      return { found: page.data.map((hit) => rank(hit.id)), hasMore: page.pagination.hasMore, cursor: page.pagination.nextCursor !== null, operations: [...operations].sort() };
    };
    for (const limit of [1, 3, 20]) for (const caps of [true, false]) expect(await list(speaking, limit, caps)).toEqual(await list(silent, limit, caps));
    expect(await list(silent, 20, true)).toMatchObject({ found: [2, 1, 0], hasMore: false });
  });

  it('un message flouté ne coûte aucune lecture à un client qui ne sait pas le voiler', async () => {
    const world = async (n: number, word: string) => {
      const who = await reader(n);
      await write(100 + n, who.thread, [{ content: word, isBlurred: true, effectFlags: BLURRED }, { translations: { fr: { text: word } }, isBlurred: true }, { content: word, effectFlags: BLURRED }]);
      return who;
    };
    const ask = async ({ userId }: { readonly userId: string }) => {
      const { client, operations } = counted();
      const page = await searchMessagesForReader(client, { userId, languages: ['fr'], query: 'framboise', limit: 5 });
      return { found: page.data.length, operations: [...operations].sort() };
    };
    const [silent, speaking] = [await world(3, 'cerise'), await world(4, 'framboise')];
    expect(await ask(speaking)).toEqual(await ask(silent));
  });

  it('le nombre de lectures d’une page ne dépend ni du nombre de messages, ni de celui des pièces', async () => {
    const world = async (n: number, size: number) => {
      const who = await reader(n);
      await write(100 + n, who.thread, Array.from({ length: size }, () => ({})));
      await Promise.all(Array.from({ length: Math.min(40, size) }, (_, k) => attach(id(100 + n, k), { originalName: `photo-${k}.jpg` })));
      return who;
    };
    const reads = async (who: Awaited<ReturnType<typeof world>>) => {
      const { client, operations } = counted();
      await inThread(client, who, 'introuvable');
      const thread = operations.length;
      await searchMessagesForReader(client, { userId: who.userId, languages: ['fr'], query: 'introuvable', limit: 20, protectionCaps: true });
      return { thread, list: operations.length - thread };
    };
    expect(await reads(await world(5, 900))).toEqual(await reads(await world(6, 3)));
  });

  it('trouve une pièce par son nom où qu’elle soit dans le fil, à la lettre, sans la rendre deux fois', async () => {
    const who = await reader(7);
    await write(107, who.thread, Array.from({ length: 150 }, (_, n) => (n === 140 ? { content: 'le Plan (v2).PDF' } : {})));
    await attach(id(107, 2), { originalName: 'Plan (v2).pdf' });
    await attach(id(107, 140), { originalName: 'plan (v2).pdf' });
    await attach(id(107, 100), { originalName: 'plan v2 pdf' });
    expect((await inThread(prisma, who, 'plan (v2).pdf')).ids.map(rank)).toEqual([140, 2]);
    expect((await inThread(prisma, who, 'plan (v2).pdf', 21, { AND: [keysetBeforeClause({ createdAt: at(140).toISOString(), id: id(107, 140) })] })).ids.map(rank)).toEqual([2]);
  });

  it('ne cherche le nom d’une pièce que sur un message que le serveur lit', async () => {
    const who = await reader(11);
    const modes = [{}, { encryptionMode: null }, { encryptionMode: 'server' }, { encryptionMode: 'hybrid' }, { encryptionMode: 'e2ee' }, { encryptionMode: 'inconnu' }];
    await write(111, who.thread, modes);
    await Promise.all(modes.map((_, n) => attach(id(111, n), { originalName: 'recette.pdf' })));
    expect((await inThread(prisma, who, 'recette')).ids.map(rank)).toEqual([3, 2, 1, 0]);
  });

  it('trouve une transcription et ses traductions au-delà du premier lot, et sert la plus récente d’abord', async () => {
    const who = await reader(8);
    await write(108, who.thread, Array.from({ length: 260 }, () => ({ messageType: 'audio' })));
    await prisma.messageAttachment.createMany({ data: Array.from({ length: 260 }, (_, n) => ({
      messageId: id(108, n), fileName: 'f', originalName: 'f.m4a', mimeType: 'audio/m4a', fileSize: 1, filePath: `t-${n}`, fileUrl: `t-${n}`, uploadedBy: AUTHOR,
      transcription: { text: n === 3 ? 'un mot de Mirabelle' : 'bruit', language: 'fr' }, ...(n === 5 ? { translations: { en: { transcription: 'a mirabelle word' } } } : {}),
    })) as never });
    const page = await searchMessagesForReader(prisma, { userId: who.userId, languages: ['fr'], query: 'mirabelle', limit: 5, protectionCaps: true });
    expect(page.data.map((hit) => [rank(hit.id), hit.match])).toEqual([[5, 'transcript'], [3, 'transcript']]);
    expect(page.pagination.hasMore).toBe(false);
  });

  it('parcourt tout, sans perte ni doublon, au milieu d’un même instant', async () => {
    const who = await reader(9);
    await write(109, who.thread, Array.from({ length: 30 }, (_, n) => ({ createdAt: at(7), ...(n % 2 ? { content: 'une cassis' } : { translations: { en: { text: 'Cassis' } } }) })));
    const walk = async (cursor?: string): Promise<number[]> => {
      const { data, pagination } = await searchMessagesForReader(prisma, { userId: who.userId, languages: ['fr'], query: 'cassis', limit: 4, cursor });
      return [...data.map((hit) => rank(hit.id)), ...(pagination.nextCursor ? await walk(pagination.nextCursor) : [])];
    };
    expect(await walk()).toEqual(Array.from({ length: 30 }, (_, n) => 29 - n));
  });

  it('reprend après une ligne du même instant quand la première lecture n’a rendu que des pièces protégées', async () => {
    const who = await reader(12);
    await write(112, who.thread, Array.from({ length: 30 }, () => ({ createdAt: at(7), content: 'une myrtille' })));
    await Promise.all(Array.from({ length: 25 }, (_, n) => attach(id(112, 5 + n), { isViewOnce: true })));
    expect((await inThread(prisma, who, 'myrtille', 6)).ids.map(rank)).toEqual([4, 3, 2, 1, 0]);
    const page = await searchMessagesForReader(prisma, { userId: who.userId, languages: ['fr'], query: 'myrtille', limit: 5 });
    expect(page.data.map((hit) => rank(hit.id))).toEqual([4, 3, 2, 1, 0]);
  });

  it('trouve « İstanbul » dans une traduction, dont la minuscule tient sur deux signes', async () => {
    const who = await reader(10);
    await write(110, who.thread, [{ translations: { tr: { text: 'Yarın İstanbul’dayım' } } }]);
    const page = await searchMessagesForReader(prisma, { userId: who.userId, languages: ['fr'], query: 'İstanbul', limit: 4 });
    expect(page.data.map((hit) => rank(hit.id))).toEqual([0]);
  });
});
