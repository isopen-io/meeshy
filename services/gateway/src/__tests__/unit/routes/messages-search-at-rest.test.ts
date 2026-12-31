/**
 * #14367, #26229 — CHERCHER DANS UNE CONVERSATION CHIFFRÉE AU REPOS.
 *
 * Les deux adresses de la recherche d'un fil, `GET …/messages/search` et
 * `GET …/messages?view=search`, trouvent un mot que la base ne garde que
 * chiffré, sous les mêmes lois que la recherche en clair. La clause `where` de
 * la production est ÉVALUÉE sur la table en mémoire, et les messages sont
 * scellés par les vrais services.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach, afterAll } from '@jest/globals';
import Fastify from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { MESSAGE_EFFECT_FLAGS } from '@meeshy/shared/types/message-effect-flags';

const mockLogged: unknown[][] = [];
jest.mock('../../../utils/logger-enhanced', () => {
  const log = (...args: unknown[]) => { mockLogged.push(args); };
  const logger: Record<string, unknown> = { error: log, warn: log, info: log, debug: log, trace: log };
  return { enhancedLogger: { child: () => logger }, performanceLogger: { child: () => logger } };
});
jest.mock('../../../utils/conversation-id-cache', () => ({ resolveConversationId: async (_prisma: unknown, id: string) => id }));
jest.mock('../../../routes/conversations/utils/access-control', () => ({
  ...(jest.requireActual('../../../routes/conversations/utils/access-control') as Record<string, unknown>),
  canAccessConversation: async () => true,
}));
jest.mock('../../../services/MentionService', () => ({ resolveMentionedUsers: async () => [] }));
jest.mock('../../../services/message-translation/MessageTranslationService', () => ({ MessageTranslationService: jest.fn() }));
jest.mock('../../../services/messaging/MessagingService', () => ({ MessagingService: jest.fn() }));
jest.mock('../../../services/TrackingLinkService', () => ({ TrackingLinkService: jest.fn() }));
jest.mock('../../../services/attachments', () => ({ AttachmentService: jest.fn() }));
jest.mock('../../../services/PrivacyPreferencesService', () => ({ PrivacyPreferencesService: jest.fn() }));
jest.mock('../../../services/PresenceVisibilityService', () => ({ getPresenceVisibilityService: () => ({ resolveForTargets: async () => new Map() }) }));
jest.mock('../../../services/EncryptionService', () => {
  const actual = jest.requireActual('../../../services/EncryptionService') as typeof import('../../../services/EncryptionService');
  return { ...actual, getEncryptionService: async (prisma: PrismaClient) => new actual.EncryptionService(prisma) };
});

import { registerMessagesRoutes } from '../../../routes/conversations/messages';
import { AT_REST_EMPTY_SCAN_LIMIT, AT_REST_SCAN_LIMIT } from '../../../services/messaging/atRestSearch';
import { READ_VISIBLE_LIMIT } from '../../../services/messaging/searchVisibleRows';
import { keyStore, keyTables, sealer } from '../../helpers/at-rest-messages';
import { nativeSearchReads } from '../../helpers/raw-aggregate';
import { findManyIn, type Doc } from '../search/where-eval';

const CONV = '507f1f77bcf86cd799439101';
const OTHER_CONV = '507f1f77bcf86cd799439102';
const READER = '507f1f77bcf86cd799439122';
const SEAT = '507f1f77bcf86cd799439133';
const AUTHOR = '507f1f77bcf86cd799439144';

const savedKey = process.env.ENCRYPTION_MASTER_KEY;
afterAll(() => {
  if (savedKey === undefined) delete process.env.ENCRYPTION_MASTER_KEY;
  else process.env.ENCRYPTION_MASTER_KEY = savedKey;
});
beforeEach(() => {
  process.env.ENCRYPTION_MASTER_KEY = Buffer.alloc(32, 7).toString('base64');
  mockLogged.length = 0;
});

const thread = () => {
  const store = keyStore();
  const seal = sealer(store);
  const clock = { at: 0 };
  const row = (over: Doc): Doc => {
    clock.at += 1;
    return {
      id: `660000000000000000${String(clock.at).padStart(6, '0')}`,
      conversationId: CONV, senderId: AUTHOR, content: '', originalLanguage: 'fr', messageType: 'text', messageSource: 'user', translations: null, metadata: null,
      createdAt: new Date(Date.UTC(2026, 10, 1, 10, 0, clock.at)), replyToId: null, isEncrypted: false, encryptionMode: null,
      encryptedContent: null, encryptionMetadata: null, isViewOnce: false, isBlurred: false, effectFlags: 0, ephemeralDuration: null,
      expiresAt: null, deletedAt: null, attachments: [],
      sender: { id: AUTHOR, userId: 'u-author', displayName: 'Ada', avatar: null, type: 'member', user: null },
      ...over,
    };
  };
  return {
    store,
    clear: (content: string, over: Doc = {}) => row({ content, ...over }),
    sealed: async (content: string, over: Doc = {}, conversationId = CONV) => row({ ...(await seal.text(conversationId, content)), conversationId, ...over }),
    translation: (text: string) => seal.translation(CONV, text),
  };
};

type Setting = {
  readonly store: ReturnType<typeof keyStore>;
  readonly messages: readonly Doc[];
  readonly mode?: string;
  readonly seat?: Doc;
  readonly hidden?: readonly string[];
  readonly clearHistoryBefore?: Date;
  /** Ce que le lecteur a reçu, et quand : le décompte d'une flamme en part. */
  readonly received?: readonly Doc[];
};

const prismaOf = ({ store, messages, mode = 'server', seat = {}, hidden = [], clearHistoryBefore, received = [] }: Setting) => {
  const { conversationKeys, serverEncryptionKey } = keyTables(store);
  const mine = { id: SEAT, userId: READER, conversationId: CONV, isActive: true, role: 'member', joinedAt: new Date('2026-01-01'), historyVisibleFrom: null, shareLinkId: null, permissions: null, user: { role: 'USER' }, ...seat };
  return {
    participant: { findFirst: async () => mine, findUnique: async () => mine, findMany: async () => [] },
    conversationShareLink: { findUnique: async () => null, findFirst: async () => null, findMany: async () => [] },
    userConversationPreferences: { findUnique: async () => (clearHistoryBefore ? { clearHistoryBefore } : null), findFirst: async () => (clearHistoryBefore ? { clearHistoryBefore } : null), findMany: async () => [] },
    userMessageDeletion: { findMany: async () => hidden.map((messageId) => ({ messageId })) },
    serverEncryptionKey,
    conversation: {
      findUnique: async (args: { where: { id: string } }) => ({ ...(await conversationKeys(args)), encryptionMode: mode, type: 'group' }),
      findFirst: async () => ({ id: CONV, encryptionMode: mode, type: 'group' }),
    },
    message: {
      findFirst: async (args: { where?: Doc; select?: Record<string, unknown> }) => findManyIn(messages, { ...args, take: 1 })[0] ?? null,
      findMany: async (args: { where?: Doc; select?: Record<string, unknown>; take?: number }) => findManyIn(messages, args),
      aggregateRaw: nativeSearchReads(() => messages).messages,
      count: async (args: { where?: Doc }) => findManyIn(messages, args).length,
    },
    messageStatusEntry: { findMany: async () => received },
    user: { findFirst: async () => ({ systemLanguage: 'fr', regionalLanguage: null, customDestinationLanguage: null, deviceLocale: null }), findMany: async () => [] },
    reaction: { findMany: async () => [] },
    attachmentStatusEntry: { findMany: async () => [] },
    postComment: { findMany: async () => [] },
    post: { findMany: async () => [] },
  };
};

type Page = {
  readonly data: Doc[];
  readonly cursorPagination: { readonly hasMore: boolean; readonly nextCursor: string | null };
  readonly pagination?: { readonly total?: number; readonly hasMore: boolean };
};
const ask = async (setting: Setting, path: string): Promise<Page & { readonly wire: string }> => {
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  Object.assign(app, { socketIOHandler: { getManager: () => null }, notificationService: null });
  const auth = async (request: { authContext?: unknown }) => {
    request.authContext = { type: 'registered', isAuthenticated: true, isAnonymous: false, userId: READER, registeredUser: { id: READER, role: 'USER' } };
  };
  registerMessagesRoutes(app, prismaOf(setting) as never, {} as never, auth as never, auth as never);
  const response = await app.inject({ method: 'GET', url: `/conversations/${CONV}/${path}` });
  await app.close();
  expect(response.statusCode).toBe(200);
  return { ...(response.json() as Page), wire: response.body };
};
const chatter = (template: Doc, length: number): Doc[] => Array.from({ length }, (_, n) => ({
  ...template, id: `6700000000000000${String(n).padStart(8, '0')}`, createdAt: new Date(Date.UTC(2026, 10, 2) + n * 1000),
}));
const contents = (page: Page) => page.data.map((message) => message.content);

describe.each([
  ['GET …/messages/search', (q: string, limit: number, cursor: string | null) => `messages/search?q=${encodeURIComponent(q)}&limit=${limit}${cursor ? `&cursor=${cursor}` : ''}`],
  ['GET …/messages?view=search', (q: string, limit: number, cursor: string | null) => `messages?view=search&q=${encodeURIComponent(q)}&limit=${limit}${cursor ? `&before=${cursor}` : ''}`],
])('%s — les messages chiffrés au repos', (_address, path) => {
  const search = (setting: Setting, q: string, { limit = 20, cursor = null }: { limit?: number; cursor?: string | null } = {}) => ask(setting, path(q, limit, cursor));

  it('trouve le mot et sert le message ouvert, rangé avec les messages en clair', async () => {
    const { store, clear, sealed } = thread();
    const messages = [await sealed('la plage de galets'), clear('une plage au sud'), await sealed('Plage interdite'), await sealed('rien ici')];

    const page = await search({ store, messages }, 'PLAGE');

    expect(contents(page)).toEqual(['Plage interdite', 'une plage au sud', 'la plage de galets']);
    expect(page.data[0]).toMatchObject({ isEncrypted: false, encryptionMode: 'server' });
    expect(page.cursorPagination).toMatchObject({ hasMore: false });
    messages.filter((message) => message.encryptedContent).forEach((message) => {
      expect(page.wire).not.toContain(String(message.encryptedContent));
      expect(page.wire).not.toContain(String((message.encryptionMetadata as Doc).keyId));
    });
  });

  it('trouve le mot dans une traduction chiffrée', async () => {
    const { store, sealed, translation } = thread();
    const messages = [await sealed('see you at the beach', { originalLanguage: 'en' })];
    messages[0].translations = { fr: await translation('on se voit à la plage') };

    const page = await search({ store, messages }, 'plage');

    expect(contents(page)).toEqual(['see you at the beach']);
    expect(page.wire).not.toContain(String((messages[0].translations as Record<string, Doc>).fr.text));
  });

  it('garde chaque loi du lecteur', async () => {
    const { store, sealed } = thread();
    await sealed('amorce');
    const below = await sealed('plage d’avant mon arrivée');
    const arrival = await sealed('plage depuis mon arrivée');
    const hidden = await sealed('plage supprimée pour moi');
    const messages = [
      below, arrival, hidden,
      await sealed('plage voisine', {}, OTHER_CONV),
      await sealed('plage supprimée', { deletedAt: new Date() }),
      await sealed('plage vue unique', { isViewOnce: true }),
      await sealed('plage éphémère', { effectFlags: MESSAGE_EFFECT_FLAGS.EPHEMERAL, ephemeralDuration: 60, expiresAt: new Date(Date.now() + 60_000) }),
      await sealed('plage à pièce protégée', { attachments: [{ id: 'a', isViewOnce: true, isBlurred: false, effectFlags: 0 }] }),
    ];

    expect(contents(await search({ store, messages, seat: { joinedAt: arrival.createdAt, historyVisibleFrom: arrival.createdAt }, hidden: [String(hidden.id)] }, 'plage')))
      .toEqual(['plage depuis mon arrivée']);
    expect(contents(await search({ store, messages, clearHistoryBefore: hidden.createdAt as Date }, 'plage'))).toEqual(['plage supprimée pour moi']);
  });

  it('ne cherche plus dans une conversation passée au bout en bout', async () => {
    const { store, sealed } = thread();
    expect(contents(await search({ store, messages: [await sealed('plage d’avant')], mode: 'e2ee' }, 'plage'))).toEqual([]);
  });

  it('ignore une ligne qu’aucune clé n’ouvre, sans rien retirer aux autres ni la trouver par son chiffré', async () => {
    const { store, sealed } = thread();
    const lost = await sealed('plage perdue');
    const foreign = await sealed('plage recopiée', {}, OTHER_CONV);
    const messages = [
      { ...lost, encryptionMetadata: { ...(lost.encryptionMetadata as Doc), keyId: 'cle-absente' } },
      { ...foreign, conversationId: CONV },
      await sealed('plage lisible'),
    ];

    expect(contents(await search({ store, messages }, 'plage'))).toEqual(['plage lisible']);
    expect(contents(await search({ store, messages }, String(lost.encryptedContent).slice(0, 12)))).toEqual([]);
    expect(JSON.stringify(mockLogged)).not.toMatch(/plage|perdue|recopiée/i);
  });

  it('page après page, sans doublon ni trou, même dans une seule milliseconde', async () => {
    const { store, clear, sealed } = thread();
    const at = new Date(Date.UTC(2026, 10, 5));
    const messages: Doc[] = [];
    for (const n of [0, 1, 2, 3, 4, 5, 6]) messages.push(n % 2 === 0 ? await sealed(`plage ${n}`, { createdAt: at }) : clear(`plage ${n}`, { createdAt: at }));
    const walk = async (cursor: string | null, pages: unknown[][]): Promise<unknown[][]> => {
      const page = await search({ store, messages }, 'plage', { limit: 2, cursor });
      const next = [...pages, contents(page)];
      return page.cursorPagination.hasMore ? walk(page.cursorPagination.nextCursor, next) : next;
    };
    expect(await walk(null, [])).toEqual([['plage 6', 'plage 5'], ['plage 4', 'plage 3'], ['plage 2', 'plage 1'], ['plage 0']]);
  });

  it('descend sous les derniers messages ouverts plutôt que de rendre une page vide', async () => {
    const { store, clear, sealed } = thread();
    const messages = [await sealed('plage tout en bas'), clear('plage claire tout en bas'), ...chatter(await sealed('bavardage'), AT_REST_SCAN_LIMIT + 50)];

    const page = await search({ store, messages }, 'plage');

    expect(contents(page)).toEqual(['plage claire tout en bas', 'plage tout en bas']);
    expect(page.cursorPagination.hasMore).toBe(false);
  });

  it('s’arrête au plafond ordinaire quand la page a déjà une réponse, et reprend là', async () => {
    const { store, clear, sealed } = thread();
    const bottom = await sealed('plage tout en bas');
    const noise = chatter(await sealed('bavardage'), AT_REST_SCAN_LIMIT + 50);
    const setting = { store, messages: [bottom, ...noise, clear('plage récente', { createdAt: new Date(Date.UTC(2026, 11, 1)) })] };

    const first = await search(setting, 'plage');
    expect(contents(first)).toEqual(['plage récente']);
    expect(first.cursorPagination.hasMore).toBe(true);
    expect(contents(await search(setting, 'plage', { cursor: first.cursorPagination.nextCursor }))).toEqual(['plage tout en bas']);
  });

  it('dit qu’il reste à chercher quand même le long balayage s’arrête avant la fin, et reprend où il s’est arrêté', async () => {
    const { store, sealed } = thread();
    const setting = { store, messages: [await sealed('plage tout en bas'), ...chatter(await sealed('bavardage'), AT_REST_EMPTY_SCAN_LIMIT + 50)] };

    const first = await search(setting, 'plage');
    expect(contents(first)).toEqual([]);
    expect(first.cursorPagination.hasMore).toBe(true);

    const second = await search(setting, 'plage', { cursor: first.cursorPagination.nextCursor });
    expect(contents(second)).toEqual(['plage tout en bas']);
    expect(second.cursorPagination.hasMore).toBe(false);
  });

  it.each(['chiffrée au repos', 'en clair'])('la page et sa suite ne disent rien du texte d’une vue unique %s', async (kind) => {
    const { store, clear, sealed } = thread();
    const ordinary = [clear('le code est 44'), clear('le code est 44')];
    const target = kind === 'en clair' ? clear('le code est 4471', { isViewOnce: true }) : await sealed('le code est 4471', { isViewOnce: true });
    const ask = async (messages: readonly Doc[]) => {
      const page = await search({ store, messages }, 'code est 44', { limit: 1 });
      return { data: page.data.map(({ id }) => id), hasMore: page.cursorPagination.hasMore, nextCursor: page.cursorPagination.nextCursor };
    };

    const without = await ask(ordinary);
    expect(without.hasMore).toBe(true);
    expect(await ask([...ordinary, target])).toEqual(without);
  });
});

describe.each([
  ['GET …/messages/search', (limit: number, cursor: string | null) => `messages/search?q=plage&limit=${limit}${cursor ? `&cursor=${cursor}` : ''}`],
  ['GET …/messages?view=search', (limit: number, cursor: string | null) => `messages?view=search&q=plage&limit=${limit}${cursor ? `&before=${cursor}` : ''}`],
])('%s — une réponse morte avec la flamme qu’elle cite (#26907)', (_address, path) => {
  const died = new Date(Date.UTC(2026, 10, 1));
  const flameIn = ({ clear }: ReturnType<typeof thread>) => clear('vieille flamme', { effectFlags: MESSAGE_EFFECT_FLAGS.EPHEMERAL, ephemeralDuration: 30, expiresAt: died });
  const receivedOf = (flame: Doc) => [{ messageId: flame.id, participantId: SEAT, ephemeralExpiresAt: died }];

  it.each([
    ['en clair', async ({ clear }: ReturnType<typeof thread>, over: Doc) => clear('plage morte', over)],
    ['trouvée par sa traduction', async ({ clear }: ReturnType<typeof thread>, over: Doc) => clear('dead beach', { translations: { fr: { text: 'plage morte' } }, ...over })],
    ['chiffrée au repos', async ({ sealed }: ReturnType<typeof thread>, over: Doc) => sealed('plage morte', over)],
  ])('ne prend la place d’aucun résultat, %s', async (_kind, reply) => {
    const world = thread();
    const flame = flameIn(world);
    const older = [world.clear('plage 1'), await world.sealed('plage 2'), world.clear('beach', { translations: { fr: { text: 'plage 3' } } })];
    const setting = { store: world.store, messages: [flame, ...older, await reply(world, { replyToId: flame.id }), await reply(world, { replyToId: flame.id })], received: receivedOf(flame) };

    const walk = async (cursor: string | null): Promise<string[][]> => {
      const page = await ask(setting, path(1, cursor));
      return [contents(page) as string[], ...(page.cursorPagination.hasMore ? await walk(page.cursorPagination.nextCursor) : [])];
    };
    expect(await walk(null)).toEqual([['beach'], ['plage 2'], ['plage 1']]);
  });

  it('laisse paraître le résultat plus ancien que seul le contenu porte', async () => {
    const world = thread();
    const flame = flameIn(world);
    const messages = [flame, world.clear('plage'), ...Array.from({ length: 3 }, () => world.clear('plage morte', { replyToId: flame.id }))];
    const page = await ask({ store: world.store, messages, received: receivedOf(flame) }, path(1, null));
    expect(contents(page)).toEqual(['plage']);
    expect(page.cursorPagination.hasMore).toBe(false);
  });

  it('dit où reprendre quand elles sont trop nombreuses pour une lecture, et y trouve le résultat', async () => {
    const world = thread();
    const flame = flameIn(world);
    const setting = { store: world.store, messages: [flame, world.clear('plage vivante'), ...chatter(world.clear('plage morte', { replyToId: flame.id }), READ_VISIBLE_LIMIT + 50)], received: receivedOf(flame) };

    const first = await ask(setting, path(5, null));
    expect(contents(first)).toEqual([]);
    expect(first.cursorPagination.hasMore).toBe(true);
    const second = await ask(setting, path(5, first.cursorPagination.nextCursor));
    expect(contents(second)).toEqual(['plage vivante']);
    expect(second.cursorPagination.hasMore).toBe(false);
  });
});

describe('GET …/messages?view=media — l’index des messages chiffrés au repos', () => {
  const index = (setting: Setting, query: string) => ask(setting, `messages?view=media&${query}`);
  const pdf = (originalName: string): Doc => ({ id: originalName, mimeType: 'application/pdf', originalName, isViewOnce: false, isBlurred: false, effectFlags: 0, encryptionMode: null });

  it.each(['chiffrée au repos', 'en clair'])('cherchée par un mot, ni son total ni sa suite ne disent rien d’une flamme %s', async (kind) => {
    const { store, clear, sealed } = thread();
    const flame = { effectFlags: MESSAGE_EFFECT_FLAGS.EPHEMERAL, ephemeralDuration: 30, expiresAt: new Date(Date.now() - 60_000) };
    const answer = async (secret: string) => {
      const target = kind === 'en clair' ? clear(secret, flame) : await sealed(secret, flame);
      const page = await index({ store, messages: [{ ...ordinary }, { ...target, id: '660000000000000000999999' }] }, 'kinds=link&q=plage&limit=1');
      return { data: page.data.map(({ id }) => id), pagination: page.pagination, cursor: page.cursorPagination };
    };
    const ordinary = clear('plage https://exemple.test/a');

    const without = await answer('https://exemple.test/b');
    expect(without.pagination?.total).toBe(1);
    expect(await answer('plage https://exemple.test/b')).toEqual(without);
  });

  it.each(['chiffrée au repos', 'en clair'])('ne laisse répondre au mot aucune flamme sans durée à plusieurs effets, %s (#26907)', async (kind) => {
    const { store, clear, sealed } = thread();
    const { EPHEMERAL, CONFETTI, SHAKE } = MESSAGE_EFFECT_FLAGS;
    const flame = { effectFlags: EPHEMERAL | CONFETTI | SHAKE };
    const ordinary = clear('plage https://exemple.test/a', { effectFlags: CONFETTI | SHAKE });
    const target = kind === 'en clair' ? clear('plage https://exemple.test/b', flame) : await sealed('plage https://exemple.test/b', flame);
    const page = await index({ store, messages: [ordinary, target] }, 'kinds=link&q=plage&limit=1');
    expect(contents(page)).toEqual(['plage https://exemple.test/a']);
    expect(page.pagination).toMatchObject({ total: 1, hasMore: false });
    expect(page.cursorPagination.hasMore).toBe(false);
  });

  it('range un message chiffré sous « liens » et « conversations », avec un total juste', async () => {
    const { store, clear, sealed } = thread();
    const messages = [
      await sealed('voir https://exemple.test/a'),
      clear('voir http://exemple.test/b'),
      await sealed('viens : https://meeshy.me/chat/abc'),
      await sealed('sans adresse'),
      await sealed('https://exemple.test/une-fois', { isViewOnce: true }),
    ];

    const links = await index({ store, messages }, 'kinds=link&limit=2');
    expect(contents(links)).toEqual(['viens : https://meeshy.me/chat/abc', 'voir http://exemple.test/b']);
    expect(links.pagination).toMatchObject({ total: 3, hasMore: true });
    expect(links.cursorPagination.hasMore).toBe(true);

    const rest = await index({ store, messages }, `kinds=link&limit=2&before=${links.cursorPagination.nextCursor}`);
    expect(contents(rest)).toEqual(['voir https://exemple.test/a']);
    expect(rest.cursorPagination.hasMore).toBe(false);

    expect(contents(await index({ store, messages }, 'kinds=conversation'))).toEqual(['viens : https://meeshy.me/chat/abc']);
  });

  it('cherche le mot dans la légende chiffrée, sous le genre demandé', async () => {
    const { store, clear, sealed } = thread();
    const messages = [
      await sealed('le devis de juin', { attachments: [pdf('a.pdf')] }),
      await sealed('le devis sans pièce'),
      await sealed('autre chose', { attachments: [pdf('devis-juillet.pdf')] }),
      await sealed('devis https://exemple.test', {}),
      clear('un devis en clair', { attachments: [pdf('b.pdf')] }),
    ];

    const documents = await index({ store, messages }, 'kinds=document&q=Devis');
    expect(contents(documents)).toEqual(['un devis en clair', 'autre chose', 'le devis de juin']);
    expect(documents.pagination).toMatchObject({ total: 3, hasMore: false });
    expect(contents(await index({ store, messages }, 'kinds=link&q=devis&total=false'))).toEqual(['devis https://exemple.test']);
    expect(contents(await index({ store, messages }, 'kinds=document,link&q=devis'))).toHaveLength(4);
  });

  it('garde le plancher, le masquage et le bout en bout', async () => {
    const { store, sealed } = thread();
    const below = await sealed('https://exemple.test/avant');
    const arrival = await sealed('https://exemple.test/depuis');
    const hidden = await sealed('https://exemple.test/masque');
    const setting: Setting = { store, messages: [below, arrival, hidden], seat: { joinedAt: arrival.createdAt, historyVisibleFrom: arrival.createdAt }, hidden: [String(hidden.id)] };

    const page = await index(setting, 'kinds=link');
    expect(contents(page)).toEqual(['https://exemple.test/depuis']);
    expect(page.pagination).toMatchObject({ total: 1 });
    expect(contents(await index({ ...setting, mode: 'e2ee' }, 'kinds=link'))).toEqual([]);
  });

  it('n’ouvre rien pour un genre que la base sait lire seule', async () => {
    const { store, sealed } = thread();
    const messages = [await sealed('le contrat', { attachments: [pdf('a.pdf')] })];
    const setting = { store, messages };
    const page = await index(setting, 'kinds=document');
    expect(contents(page)).toEqual(['le contrat']);
    expect(page.pagination).toMatchObject({ total: 1 });
  });

  it('descend sous les derniers messages ouverts plutôt que de rendre une page vide', async () => {
    const { store, clear, sealed } = thread();
    const setting = { store, messages: [await sealed('https://exemple.test/bas'), clear('https://exemple.test/clair'), ...chatter(await sealed('bavardage'), AT_REST_SCAN_LIMIT + 50)] };

    const page = await index(setting, 'kinds=link');

    expect(contents(page)).toEqual(['https://exemple.test/clair', 'https://exemple.test/bas']);
    expect(page.cursorPagination.hasMore).toBe(false);
  });

  it('s’arrête au plafond ordinaire quand la page a déjà un lien en clair', async () => {
    const { store, clear, sealed } = thread();
    const bottom = await sealed('https://exemple.test/bas');
    const noise = chatter(await sealed('bavardage'), AT_REST_SCAN_LIMIT + 50);
    const setting = { store, messages: [bottom, ...noise, clear('https://exemple.test/haut', { createdAt: new Date(Date.UTC(2026, 11, 1)) })] };

    const page = await index(setting, 'kinds=link');
    expect(contents(page)).toEqual(['https://exemple.test/haut']);
    expect(page.cursorPagination.hasMore).toBe(true);
  });

  it('dit qu’il reste à lire quand même le long balayage s’arrête avant la fin, et reprend où il s’est arrêté', async () => {
    const { store, sealed } = thread();
    const setting = { store, messages: [await sealed('https://exemple.test/bas'), ...chatter(await sealed('bavardage'), AT_REST_EMPTY_SCAN_LIMIT + 50)] };

    const first = await index(setting, 'kinds=link');
    expect(contents(first)).toEqual([]);
    expect(first.cursorPagination.hasMore).toBe(true);
    expect(first.pagination).toMatchObject({ hasMore: true });

    const second = await index(setting, `kinds=link&before=${first.cursorPagination.nextCursor}`);
    expect(contents(second)).toEqual(['https://exemple.test/bas']);
    expect(second.cursorPagination.hasMore).toBe(false);
  });
});
