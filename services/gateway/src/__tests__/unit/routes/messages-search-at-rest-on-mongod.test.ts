/**
 * CHERCHER DANS DES MESSAGES CHIFFRÉS AU REPOS, SUR UN MONGODB RÉEL (#14367).
 *
 * Les témoins en mémoire jugent les lois ; celui-ci juge ce qu'eux ne peuvent
 * pas : les clauses telles que la base les lit (clé absente, nulle, présente),
 * la reprise du balayage sous l'ordre réel, et ce que la base contient APRÈS
 * une recherche.
 *
 * @jest-environment node
 */
import { it, expect, beforeAll, afterAll, jest } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { MESSAGE_EFFECT_FLAGS } from '@meeshy/shared/types/message-effect-flags';
import { describeWithMongod, startReplicaSet, type ReplicaSet } from '../../helpers/mongod-suite';
import { createGatewayPrisma } from '../../../utils/gateway-prisma';
import { EncryptionService } from '../../../services/EncryptionService';
import { EncryptionHelper } from '../../../services/message-translation/EncryptionHelper';
import { resolveSearchMessageIds } from '../../../routes/conversations/messages-list-views';
import { mediaAtRest, withMediaAtRest } from '../../../routes/conversations/messages-list-at-rest-term';
import { ouvertureDeMedia, predicatDeMedia } from '../../../routes/conversations/messages-media-kinds';
import { searchMessagesForReader } from '../../../services/search/globalMessageSearch';
import { NO_PERSONAL_HIDING } from '../../../services/personalHistoryFilter';

jest.mock('@meeshy/shared/prisma/client', () => jest.requireActual('../../../../../../packages/shared/prisma/client'));

jest.setTimeout(120_000);

const id = (family: number, n: number): string => `${family.toString(16).padStart(4, '0')}${n.toString(16).padStart(20, '0')}`;
const at = (n: number): Date => new Date(Date.parse('2026-12-01T00:00:00.000Z') + n * 1000);
const READER = id(4, 1);
const CONV = id(2, 1);
const AUTHOR = id(3, 1);

describeWithMongod('la recherche dans les messages chiffrés au repos', () => {
  const configured = { url: process.env.DATABASE_URL, key: process.env.ENCRYPTION_MASTER_KEY };
  let mongo: ReplicaSet;
  let prisma: PrismaClient;

  const everyRow = async (): Promise<string> => JSON.stringify(await Promise.all([
    prisma.message.findRaw({ options: { sort: { _id: 1 } } }), prisma.serverEncryptionKey.findRaw({ options: { projection: { lastAccessedAt: 0 } } }),
  ]));

  beforeAll(async () => {
    mongo = await startReplicaSet();
    process.env.DATABASE_URL = mongo.url('recherche-au-repos');
    process.env.ENCRYPTION_MASTER_KEY = Buffer.alloc(32, 7).toString('base64');
    prisma = createGatewayPrisma();

    await prisma.user.create({ data: { id: READER, username: 'lecteur', displayName: 'Lecteur', firstName: 'L', lastName: 'L', email: 'lecteur@exemple.test', password: 'x', systemLanguage: 'fr', regionalLanguage: 'fr' } as never });
    await prisma.conversation.create({ data: { id: CONV, identifier: 'au-repos', type: 'group', title: 'Au repos', encryptionMode: 'server' } });
    await prisma.participant.createMany({ data: [
      { id: id(5, 1), conversationId: CONV, userId: READER, type: 'user', displayName: 'Lecteur', role: 'member', permissions: {}, joinedAt: at(-1000) },
      { id: AUTHOR, conversationId: CONV, type: 'user', displayName: 'Autrice', role: 'member', permissions: {}, joinedAt: at(-1000) },
    ] as never });

    const service = new EncryptionService(prisma);
    const seal = async (plaintext: string) => {
      const sealed = await service.sealAtRest({ plaintext, conversationId: CONV, preferredKeyId: null });
      return { content: '', isEncrypted: true, encryptionMode: 'server', encryptedContent: sealed.ciphertext, encryptionMetadata: { mode: 'server', ...sealed.metadata } };
    };
    const noise = await seal('bavardage');
    await prisma.conversation.update({ where: { id: CONV }, data: { serverEncryptionKeyId: noise.encryptionMetadata.keyId } });
    const { encryptedContent: text, ...sealedTranslation } = await new EncryptionHelper(prisma).encryptTranslation('le zygomatique', CONV);
    const translations = { fr: { text, ...sealedTranslation } };

    const own: Readonly<Record<number, object>> = {
      3: await seal('Zygomatique tout en bas'),
      700: { ...noise, translations },
      800: { content: 'zygomatique en clair' },
      900: { content: 'légende', isEncrypted: false, encryptionMode: 'server', translations },
      1000: await seal('voir https://exemple.test/a'),
      1050: { content: 'voir http://exemple.test/b' },
      1060: { ...(await seal('https://exemple.test/une-fois')), isViewOnce: true },
      1100: await seal('un zygomatique'),
    };
    await prisma.message.createMany({ data: Array.from({ length: 1200 }, (_, n) => ({
      id: id(16, n), conversationId: CONV, senderId: AUTHOR, originalLanguage: 'fr', deletedAt: null, createdAt: at(n), ...(own[n] ?? noise),
    })) as never });
  });

  afterAll(async () => {
    await prisma?.$disconnect();
    await mongo?.stop();
    for (const [name, value] of [['DATABASE_URL', configured.url], ['ENCRYPTION_MASTER_KEY', configured.key]] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  const rank = (messageId: string): number => Number.parseInt(messageId.slice(4), 16);

  it('trouve le mot dans le texte et les traductions, où qu’il soit dans le fil', async () => {
    const { ids, stoppedAt } = await resolveSearchMessageIds(prisma, {
      conversationId: CONV, base: { conversationId: CONV, deletedAt: null }, hiding: NO_PERSONAL_HIDING, term: 'zygomatique', wanted: 21,
    });
    expect({ found: ids.map(rank), stoppedAt }).toEqual({ found: [1100, 900, 800, 700, 3], stoppedAt: null });
  });

  it('ne lit pas la base une fois de plus quand un message protégé porte le mot, et trouve ce qui ne disparaît pas', async () => {
    const thread = id(2, 9);
    await prisma.conversation.create({ data: { id: thread, identifier: 'proteges', type: 'group', encryptionMode: 'server' } });
    const { VIEW_ONCE, EPHEMERAL, EPHEMERAL_AFTER_READ, BLURRED, CONFETTI } = MESSAGE_EFFECT_FLAGS;
    const translations = { fr: { text: 'mirabelle prune' } };
    const own: readonly object[] = [
      { content: 'mirabelle ordinaire' },
      { content: 'mirabelle floutée', isBlurred: true, effectFlags: BLURRED },
      { content: 'mirabelle à confettis', effectFlags: CONFETTI, ephemeralDuration: null, expiresAt: null },
      ...[
        { isViewOnce: true }, { effectFlags: VIEW_ONCE }, { ephemeralDuration: 30 }, { expiresAt: at(1) }, { effectFlags: EPHEMERAL },
        { effectFlags: EPHEMERAL | EPHEMERAL_AFTER_READ }, { effectFlags: EPHEMERAL_AFTER_READ | BLURRED | CONFETTI },
      ].flatMap((protection) => [{ content: 'mirabelle prune', ...protection }, { content: 'autre', translations, ...protection }]),
    ];
    await prisma.message.createMany({ data: own.map((over, n) => ({
      id: id(18, n), conversationId: thread, senderId: AUTHOR, originalLanguage: 'fr', deletedAt: null, createdAt: at(n), ...over,
    })) as never });

    const ask = async (term: string) => {
      const operations: string[] = [];
      const counted = prisma.$extends({ query: { message: { $allOperations: ({ operation, args, query }) => { operations.push(operation); return query(args); } } } });
      const { ids } = await resolveSearchMessageIds(counted as unknown as PrismaClient, {
        conversationId: thread, base: { conversationId: thread, deletedAt: null }, hiding: NO_PERSONAL_HIDING, term, wanted: 1,
      });
      return { found: ids.map(rank), operations: operations.length };
    };

    const absent = await ask('introuvable');
    expect(await ask('mirabelle prune')).toEqual({ found: [], operations: absent.operations });
    const { ids } = await resolveSearchMessageIds(prisma, {
      conversationId: thread, base: { conversationId: thread, deletedAt: null }, hiding: NO_PERSONAL_HIDING, term: 'mirabelle', wanted: 21,
    });
    expect(ids.map(rank)).toEqual([2, 1, 0]);
  });

  it('trouve les mêmes depuis la liste des conversations, ouverts, et ne range rien de ce qu’elle a ouvert', async () => {
    const before = await everyRow();
    const page = await searchMessagesForReader(prisma, { userId: READER, languages: ['fr'], query: 'Zygomatique', limit: 20 });

    expect(page.data.map((hit) => [rank(hit.id), hit.originalContent])).toEqual([
      [1100, 'un zygomatique'], [900, 'légende'], [800, 'zygomatique en clair'], [700, 'bavardage'], [3, 'Zygomatique tout en bas'],
    ]);
    expect(page.pagination.hasMore).toBe(false);
    expect(await everyRow()).toBe(before);
  });

  it('range sous « liens » un message chiffré qui en porte un, à côté des messages en clair, sans compter deux fois', async () => {
    const scope = { conversationId: CONV, deletedAt: null };
    const predicate = predicatDeMedia(['link'], undefined);
    const ouverture = ouvertureDeMedia(['link'], undefined);
    if (!ouverture) throw new Error('« liens » porte sur le texte');

    const { ids, stoppedAt } = await mediaAtRest(prisma, { conversationId: CONV, scope, hiding: NO_PERSONAL_HIDING, predicate, ouverture });
    const page = await prisma.message.findMany({ where: { AND: [scope, withMediaAtRest(predicate, ids, stoppedAt)] }, orderBy: { createdAt: 'desc' }, take: 10, select: { id: true } });

    expect({ opened: ids.map(rank), stoppedAt }).toEqual({ opened: [1000], stoppedAt: null });
    expect(page.map((row) => rank(row.id))).toEqual([1050, 1000]);
    expect(await prisma.message.count({ where: { ...scope, ...predicate } })).toBe(1);
  });
});
