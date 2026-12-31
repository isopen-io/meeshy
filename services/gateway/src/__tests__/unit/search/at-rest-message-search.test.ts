/**
 * #14367, #26229 — `GET /messages/search` trouve aussi les messages chiffrés au
 * repos : la passerelle les ouvre, cherche dedans, et ne range rien du clair.
 *
 * Le texte et les traductions sont scellés par les vrais services ; la clause
 * `where` de la production est ÉVALUÉE sur la table en mémoire.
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

const mockRepair = jest.fn(async (_prisma: unknown, _options: { conversationIds: readonly string[] }) => ({ repaired: 1 }));
jest.mock('../../../services/messaging/repairOrphanedMessageSenders', () => ({
  repairOrphanedMessageSenders: (prisma: unknown, options: { conversationIds: readonly string[] }) => mockRepair(prisma, options),
}));

jest.mock('../../../services/EncryptionService', () => {
  const actual = jest.requireActual('../../../services/EncryptionService') as typeof import('../../../services/EncryptionService');
  return { ...actual, getEncryptionService: jest.fn(async (prisma: PrismaClient) => new actual.EncryptionService(prisma)) };
});

import { registerGlobalMessageSearchRoute } from '../../../routes/search/global-search';
import { searchMessagesForReader } from '../../../services/search/globalMessageSearch';
import { getEncryptionService } from '../../../services/EncryptionService';
import { AT_REST_EMPTY_SCAN_LIMIT, AT_REST_SCAN_LIMIT } from '../../../services/messaging/atRestSearch';
import { keyStore, keyTables, sealer, type KeyStore } from '../../helpers/at-rest-messages';
import { nativeSearchReads } from '../../helpers/raw-aggregate';
import { findManyIn, matchesWhere, projected, type Doc } from './where-eval';

const READER = '650000000000000000000001';
const STRANGER = '650000000000000000000002';
const CONV_SERVER = '650000000000000000000011';
const CONV_HYBRID = '650000000000000000000012';
const CONV_CLEAR = '650000000000000000000013';
const CONV_FOREIGN = '650000000000000000000014';
const CONV_E2EE = '650000000000000000000015';
const MODES: Readonly<Record<string, string | null>> = { [CONV_SERVER]: 'server', [CONV_HYBRID]: 'hybrid', [CONV_CLEAR]: null, [CONV_FOREIGN]: 'server', [CONV_E2EE]: 'e2ee' };

const savedKey = process.env.ENCRYPTION_MASTER_KEY;
afterAll(() => {
  if (savedKey === undefined) delete process.env.ENCRYPTION_MASTER_KEY;
  else process.env.ENCRYPTION_MASTER_KEY = savedKey;
});

const world = () => {
  const store = keyStore();
  const seal = sealer(store);
  const clock = { at: 0 };
  const row = (conversationId: string, over: Doc): Doc => {
    clock.at += 1;
    return {
      id: `660000000000000000${String(clock.at).padStart(6, '0')}`,
      conversationId, content: '', originalLanguage: 'fr', messageType: 'text', messageSource: 'user', translations: null,
      createdAt: new Date(Date.UTC(2026, 10, 1, 10, 0, clock.at)), replyToId: null, isEncrypted: false, encryptionMode: null,
      encryptedContent: null, encryptionMetadata: null, isViewOnce: false, isBlurred: false, effectFlags: 0, ephemeralDuration: null,
      expiresAt: null, deletedAt: null, attachments: [],
      sender: { id: 'p-author', userId: STRANGER, displayName: 'Ada', avatar: null, user: { username: 'ada', displayName: 'Ada L.', avatar: null } },
      ...over,
    };
  };
  return {
    store,
    clear: (content: string, over: Doc = {}) => row(CONV_CLEAR, { content, ...over }),
    sealed: async (content: string, over: Doc = {}, conversationId = CONV_SERVER) =>
      row(conversationId, { ...(await seal.text(conversationId, content, conversationId === CONV_HYBRID ? 'hybrid' : 'server')), ...over }),
    translated: async (content: string, translations: Readonly<Record<string, string>>, over: Doc = {}) => {
      const text = await seal.text(CONV_SERVER, content);
      const entries = await Promise.all(Object.entries(translations).map(async ([language, plain]) => [language, await seal.translation(CONV_SERVER, plain)] as const));
      return row(CONV_SERVER, { ...text, translations: Object.fromEntries(entries), ...over });
    },
  };
};

type Setting = {
  readonly store: KeyStore;
  readonly messages: readonly Doc[];
  readonly members?: readonly string[];
  readonly joined?: Readonly<Record<string, Doc>>;
  readonly clearedBefore?: Readonly<Record<string, Date>>;
  readonly hidden?: readonly { readonly messageId: string; readonly conversationId: string }[];
  readonly display?: 'original' | 'translated';
  /** Ce que le lecteur a reçu, et quand : le décompte d'une flamme en part. */
  readonly received?: readonly Doc[];
  /** Cette lecture de messages tombe sur un expéditeur disparu. */
  readonly broken?: (args: { select?: Record<string, unknown> }) => boolean;
};

const prismaFor = ({ store, messages, members = [CONV_SERVER, CONV_HYBRID, CONV_CLEAR, CONV_E2EE], joined = {}, clearedBefore = {}, hidden = [], display = 'translated', received = [], broken = () => false }: Setting) => {
  const { conversationKeys, serverEncryptionKey } = keyTables(store);
  const native = nativeSearchReads(() => messages);
  const seats: Doc[] = members.map((conversationId) => ({
    id: `p-${conversationId}`, userId: READER, conversationId, isActive: true, bannedAt: null, role: 'member', joinedAt: new Date('2026-01-01'),
    shareLinkId: null, historyVisibleFrom: null, permissions: null, anonymousSession: null, user: { role: 'USER' }, ...joined[conversationId],
  }));
  return {
    participant: {
      findMany: async (args: { where: Doc; select?: Record<string, unknown> }) => seats.filter((seat) => matchesWhere(seat, args.where)).map((seat) => projected(seat, args.select)),
      findFirst: async () => null,
    },
    conversationShareLink: { findMany: async () => [] },
    userConversationPreferences: {
      findMany: async (args: { select?: Record<string, unknown> }) => args.select?.translationDisplay === true
        ? []
        : Object.entries(clearedBefore).map(([conversationId, clearHistoryBefore]) => ({ conversationId, clearHistoryBefore })),
    },
    userPreferences: { findUnique: async () => ({ application: { translationDisplay: display } }) },
    userMessageDeletion: { findMany: async () => hidden.map((line) => ({ ...line, message: { conversationId: line.conversationId } })) },
    messageStatusEntry: { findMany: async () => received },
    serverEncryptionKey,
    message: { findMany: jest.fn(async (args: { where?: Doc; select?: Record<string, unknown>; take?: number }) => {
      const rows = findManyIn(messages, args);
      if (rows.length > 0 && broken(args)) throw new Error('Inconsistent query result: Field sender is required to return data, got `null` instead.');
      return rows;
    }), aggregateRaw: jest.fn(native.messages) },
    messageAttachment: { aggregateRaw: native.pieces },
    conversation: {
      findUnique: conversationKeys,
      findMany: async (args: { where: { id: { in: string[] } }; select?: Record<string, unknown> }) =>
        args.where.id.in.map((id) => projected({ id, isActive: true, encryptionMode: MODES[id], identifier: `conv-${id}`, type: 'group', title: `Groupe ${id.slice(-2)}`, avatar: null }, args.select)),
    },
    user: { findUnique: async () => ({ systemLanguage: 'fr', regionalLanguage: null, customDestinationLanguage: null, deviceLocale: null }) },
  };
};

const search = async (setting: Setting, query: string, extra = '', headers: Record<string, string> = {}) => {
  const app = Fastify({ logger: false });
  const prisma = prismaFor(setting);
  registerGlobalMessageSearchRoute(app, prisma as never, async (request: { authContext?: unknown }) => {
    request.authContext = { registeredUser: { id: READER }, isAnonymous: false, userId: READER, type: 'user' };
  });
  const response = await app.inject({ method: 'GET', url: `/messages/search?q=${encodeURIComponent(query)}${extra}`, headers });
  await app.close();
  expect(response.statusCode).toBe(200);
  return { ...(response.json() as { data: Doc[]; pagination: { hasMore: boolean; nextCursor: string | null } }), wire: response.body, prisma };
};
const found = (page: { readonly data: readonly Doc[] }) => page.data.map((hit) => hit.originalContent);

beforeEach(() => {
  process.env.ENCRYPTION_MASTER_KEY = Buffer.alloc(32, 7).toString('base64');
  mockLogged.length = 0;
  (getEncryptionService as jest.Mock).mockClear();
});

describe('GET /messages/search — les messages chiffrés au repos (#14367)', () => {
  it('trouve un mot d’un message `server` et d’un message `hybrid`, rangés avec les messages en clair', async () => {
    const { store, clear, sealed } = world();
    const messages = [await sealed('la plage de galets'), clear('une plage au sud'), await sealed('Plage interdite', {}, CONV_HYBRID), await sealed('rien ici')];

    const page = await search({ store, messages }, 'PLAGE');

    expect(found(page)).toEqual(['Plage interdite', 'une plage au sud', 'la plage de galets']);
    expect(page.data[0]).toMatchObject({ content: 'Plage interdite', match: 'content', servedLanguage: null, conversation: { id: CONV_HYBRID } });
    expect(page.pagination).toEqual({ limit: 20, hasMore: false, nextCursor: null });
  });

  it('trouve un message par sa traduction chiffrée, et sert le texte du lecteur ouvert', async () => {
    const { store, translated } = world();
    const messages = [await translated('see you at the beach', { fr: 'on se voit à la plage' }, { originalLanguage: 'en' })];

    expect((await search({ store, messages }, 'plage')).data[0]).toMatchObject({
      content: 'on se voit à la plage', servedLanguage: 'fr', originalContent: 'see you at the beach',
    });
    expect((await search({ store, messages, display: 'original' }, 'plage')).data[0]).toMatchObject({ content: 'see you at the beach', servedLanguage: null });
  });

  it('sert ouverte la légende d’un vocal trouvé par sa transcription', async () => {
    const { store, sealed } = world();
    const attachments = [{ id: 'att', mimeType: 'audio/m4a', duration: 4200, isEncrypted: false, encryptionMode: null, isViewOnce: false, isBlurred: false, effectFlags: 0, transcription: { text: 'on va à la plage', language: 'fr' }, translations: null }];
    const messages = [await sealed('écoute ça', { messageType: 'audio', attachments })];

    const { data } = await search({ store, messages }, 'plage', '', { 'x-search-caps': '1' });

    expect(data).toHaveLength(1);
    expect(data[0]).toMatchObject({ match: 'transcript', originalContent: 'écoute ça', transcript: { text: 'on va à la plage' } });
  });

  it('garde chaque loi du lecteur', async () => {
    const { store, sealed } = world();
    const old = await sealed('plage effacée', {}, CONV_HYBRID);
    const beforeArrival = await sealed('plage d’avant mon arrivée');
    const arrival = await sealed('plage depuis mon arrivée');
    const hiddenForMe = await sealed('plage supprimée pour moi');
    const recent = await sealed('plage récente', {}, CONV_HYBRID);
    const messages = [
      old, beforeArrival, arrival, hiddenForMe, recent,
      await sealed('plage étrangère', {}, CONV_FOREIGN),
      await sealed('plage d’avant le bout en bout', {}, CONV_E2EE),
      await sealed('plage supprimée', { deletedAt: new Date() }),
      await sealed('plage vue unique', { isViewOnce: true }),
      await sealed('plage éphémère', { effectFlags: MESSAGE_EFFECT_FLAGS.EPHEMERAL, ephemeralDuration: 60, expiresAt: new Date(Date.now() + 60_000) }),
      await sealed('plage à pièce protégée', { attachments: [{ id: 'a', isViewOnce: true, isBlurred: false, effectFlags: 0 }] }),
      await sealed('plage floutée', { isBlurred: true }),
      await sealed('plage capturée', { messageType: 'system', messageSource: 'system', metadata: { systemEvent: { type: 'screen-capture' } } }),
    ];

    const page = await search({
      store, messages,
      joined: { [CONV_SERVER]: { joinedAt: arrival.createdAt, historyVisibleFrom: arrival.createdAt } },
      clearedBefore: { [CONV_HYBRID]: recent.createdAt as Date },
      hidden: [{ messageId: String(hiddenForMe.id), conversationId: CONV_SERVER }],
    }, 'plage');

    expect(found(page)).not.toEqual(expect.arrayContaining([expect.stringMatching(/effacée|avant|supprimée|étrangère|unique|éphémère|protégée|floutée/)]));
    expect(found(page)).toEqual(expect.arrayContaining(['plage récente', 'plage depuis mon arrivée']));
  });

  it('sert un flouté voilé à qui sait le voiler', async () => {
    const { store, sealed } = world();
    const { data } = await search({ store, messages: [await sealed('plage floutée', { isBlurred: true })] }, 'plage', '', { 'x-search-caps': '1' });
    expect(data).toEqual([expect.objectContaining({ originalContent: 'plage floutée', isBlurred: true })]);
  });

  it('ignore une ligne qu’aucune clé n’ouvre, sans rien retirer aux autres ni la trouver par son chiffré', async () => {
    const { store, sealed } = world();
    const lost = await sealed('plage perdue');
    const altered = await sealed('plage altérée', { encryptionMetadata: null });
    const messages = [
      { ...lost, encryptionMetadata: { ...(lost.encryptionMetadata as Doc), keyId: 'cle-absente' } },
      altered,
      await sealed('plage lisible'),
    ];

    expect(found(await search({ store, messages }, 'plage'))).toEqual(['plage lisible']);
    expect(found(await search({ store, messages }, String(lost.encryptedContent).slice(0, 12)))).toEqual([]);
  });

  it('n’ouvre pas le chiffré d’une autre conversation recopié dans la sienne', async () => {
    const { store, sealed } = world();
    const foreign = await sealed('plage étrangère', {}, CONV_FOREIGN);
    expect(found(await search({ store, messages: [{ ...foreign, conversationId: CONV_SERVER }] }, 'plage'))).toEqual([]);
  });

  it('se passe des messages scellés quand la clé maîtresse manque', async () => {
    const { store, clear, sealed } = world();
    const messages = [await sealed('plage scellée'), clear('plage claire')];
    delete process.env.ENCRYPTION_MASTER_KEY;

    expect(found(await search({ store, messages }, 'plage'))).toEqual(['plage claire']);
  });

  it('répare un expéditeur disparu puis rejoue la relecture', async () => {
    const { store, sealed } = world();
    const messages = [await sealed('plage orpheline')];
    mockRepair.mockClear();
    const broken = (args: { select?: Record<string, unknown> }) => args.select?.sender !== undefined && mockRepair.mock.calls.length === 0;

    expect(found(await search({ store, messages, broken }, 'plage'))).toEqual(['plage orpheline']);
    expect(mockRepair).toHaveBeenCalledTimes(1);
  });

  it('page après page, sans doublon ni trou', async () => {
    const { store, clear, sealed } = world();
    const messages: Doc[] = [];
    for (const n of [0, 1, 2, 3, 4, 5, 6]) messages.push(n % 2 === 0 ? await sealed(`plage ${n}`) : clear(`plage ${n}`));
    const walk = async (cursor: string | null, pages: unknown[][]): Promise<unknown[][]> => {
      const page = await search({ store, messages }, 'plage', `&limit=2${cursor ? `&cursor=${cursor}` : ''}`);
      const next = [...pages, found(page)];
      return page.pagination.nextCursor ? walk(page.pagination.nextCursor, next) : next;
    };
    expect(await walk(null, [])).toEqual([['plage 6', 'plage 5'], ['plage 4', 'plage 3'], ['plage 2', 'plage 1'], ['plage 0']]);
  });

  const chatter = (template: Doc, length: number): Doc[] => Array.from({ length }, (_, n) => ({
    ...template, id: `6700000000000000${String(n).padStart(8, '0')}`, createdAt: new Date(Date.UTC(2026, 10, 2) + n * 1000),
  }));

  it('descend sous les derniers messages ouverts plutôt que de rendre une page vide', async () => {
    const { store, clear, sealed } = world();
    const messages = [await sealed('plage tout en bas'), clear('plage claire tout en bas'), ...chatter(await sealed('bavardage'), AT_REST_SCAN_LIMIT + 50)];

    const page = await search({ store, messages }, 'plage');

    expect(found(page)).toEqual(['plage claire tout en bas', 'plage tout en bas']);
    expect(page.pagination).toMatchObject({ hasMore: false, nextCursor: null });
  });

  it('s’arrête au plafond ordinaire quand la page a déjà une réponse, et reprend là', async () => {
    const { store, clear, sealed } = world();
    const bottom = await sealed('plage tout en bas');
    const noise = chatter(await sealed('bavardage'), AT_REST_SCAN_LIMIT + 50);
    const top = clear('plage récente', { createdAt: new Date(Date.UTC(2026, 11, 1)) });
    const setting = { store, messages: [bottom, ...noise, top] };

    const first = await search(setting, 'plage');
    expect(found(first)).toEqual(['plage récente']);
    expect(first.pagination.hasMore).toBe(true);
    expect(found(await search(setting, 'plage', `&cursor=${first.pagination.nextCursor}`))).toEqual(['plage tout en bas']);
  });

  it('dit qu’il reste à chercher quand même le long balayage s’arrête avant la fin, et reprend où il s’est arrêté', async () => {
    const { store, sealed } = world();
    const messages = [await sealed('plage tout en bas'), ...chatter(await sealed('bavardage'), AT_REST_EMPTY_SCAN_LIMIT + 50)];

    const first = await search({ store, messages }, 'plage');
    expect(found(first)).toEqual([]);
    expect(first.pagination.hasMore).toBe(true);

    const second = await search({ store, messages }, 'plage', `&cursor=${first.pagination.nextCursor}`);
    expect(found(second)).toEqual(['plage tout en bas']);
    expect(second.pagination).toMatchObject({ hasMore: false, nextCursor: null });
  });

  it.each(['chiffrée au repos', 'en clair'])('la pagination ne dit rien du texte d’une vue unique %s', async (kind) => {
    const { store, clear, sealed } = world();
    const viewOnce = (content: string, conversationId: string) =>
      kind === 'en clair' ? Promise.resolve(clear(content, { isViewOnce: true, conversationId })) : sealed(content, { isViewOnce: true }, conversationId);
    const ordinary = clear('le code est 44, le code est 45', {});
    const target = await viewOnce('le code est 4471', CONV_SERVER);
    const probes: Doc[] = [];
    for (let n = 0; n < 60; n += 1) probes.push(await viewOnce('le code est 44, le code est 45', CONV_HYBRID));
    const ask = async (messages: readonly Doc[], query: string) => {
      const page = await search({ store, messages }, query, '&limit=1');
      return { data: found(page), pagination: page.pagination };
    };

    for (const probed of [0, 3, 19, 20, 60]) {
      const without = await ask([ordinary, ...probes.slice(0, probed)], 'code est 44');
      expect(await ask([ordinary, target, ...probes.slice(0, probed)], 'code est 44')).toEqual(without);
      expect(await ask([target, ...probes.slice(0, probed)], 'code est 44')).toEqual(await ask([target, ...probes.slice(0, probed)], 'code est 45'));
      expect(without.data).toEqual(['le code est 44, le code est 45']);
    }
  });

  it.each([
    ['vue unique', { isViewOnce: true }],
    ['flamme à durée', { ephemeralDuration: 60, expiresAt: new Date(Date.now() + 60_000) }],
    ['flamme après lecture, sans durée ni échéance', { effectFlags: MESSAGE_EFFECT_FLAGS.EPHEMERAL | MESSAGE_EFFECT_FLAGS.EPHEMERAL_AFTER_READ }],
    ['flamme après lecture à confettis', { effectFlags: MESSAGE_EFFECT_FLAGS.EPHEMERAL_AFTER_READ | MESSAGE_EFFECT_FLAGS.CONFETTI }],
  ])('n’interroge pas la base une fois de plus quand une %s porte le mot', async (_kind, protection) => {
    const { store, clear, sealed } = world();
    const reads = async (secret: string) => {
      const setting = { store, messages: [clear('plage'), clear(secret, protection), await sealed(secret, protection)] };
      const prisma = prismaFor(setting);
      const page = await searchMessagesForReader(prisma as never, { userId: READER, languages: ['fr'], query: 'plage', limit: 1 });
      return { found: page.data.map((hit) => hit.originalContent), pagination: page.pagination, reads: prisma.message.findMany.mock.calls.length };
    };
    expect(await reads('la plage')).toEqual(await reads('le jardin'));
  });

  it('ne s’arrête pas sur une réponse morte avec la flamme qu’elle cite', async () => {
    const { store, clear, sealed } = world();
    const lapsed = clear('vieille flamme', { effectFlags: MESSAGE_EFFECT_FLAGS.EPHEMERAL, ephemeralDuration: 30, expiresAt: new Date(Date.UTC(2026, 10, 1)) });
    const messages = [
      lapsed, await sealed('plage tout en bas'), ...chatter(await sealed('bavardage'), AT_REST_SCAN_LIMIT + 50),
      clear('plage morte', { replyToId: lapsed.id, createdAt: new Date(Date.UTC(2026, 11, 1)) }),
    ];
    const at = new Date(Date.UTC(2026, 10, 1));
    const received = [{ messageId: lapsed.id, participantId: `p-${CONV_CLEAR}`, ephemeralExpiresAt: at }];
    expect(found(await search({ store, messages, received }, 'plage'))).toEqual(['plage tout en bas']);
  });

  it.each(['chiffrée au repos', 'en clair'])('une réponse morte %s ne finit pas la recherche (#26907)', async (kind) => {
    const { store, clear, sealed } = world();
    const lapsed = clear('vieille flamme', { effectFlags: MESSAGE_EFFECT_FLAGS.EPHEMERAL, ephemeralDuration: 30, expiresAt: new Date(Date.UTC(2026, 10, 1)) });
    const late = { replyToId: lapsed.id, createdAt: new Date(Date.UTC(2026, 11, 1)) };
    const messages = [
      lapsed, await sealed('plage tout en bas'), ...chatter(await sealed('bavardage'), AT_REST_SCAN_LIMIT + 50),
      kind === 'en clair' ? clear('plage morte', late) : await sealed('plage morte', late),
    ];
    const received = [CONV_CLEAR, CONV_SERVER].map((id) => ({ messageId: lapsed.id, participantId: `p-${id}`, ephemeralExpiresAt: new Date(Date.UTC(2026, 10, 1)) }));
    const page = await search({ store, messages, received }, 'plage', '&limit=1');
    expect(found(page)).toEqual(['plage tout en bas']);
    expect(page.pagination).toMatchObject({ hasMore: false });
  });

  it('ne déballe la clé d’une conversation qu’une fois par requête, présente ou absente', async () => {
    const { store, sealed } = world();
    const messages: Doc[] = [];
    for (let n = 0; n < 40; n += 1) messages.push(await sealed(`plage ${n}`));
    const lost = messages.map((message, n) => ({ ...message, id: `68${String(n).padStart(22, '0')}`, encryptionMetadata: { ...(message.encryptionMetadata as Doc), keyId: 'cle-absente' } }));
    store.reads.length = 0;

    await search({ store, messages: [...messages, ...lost] }, 'plage', '&limit=50');

    expect(store.reads.filter((keyId) => keyId !== 'cle-absente')).toHaveLength(1);
    expect(store.reads.filter((keyId) => keyId === 'cle-absente')).toHaveLength(1);
  });

  it('ne touche pas au coffre quand rien n’est scellé', async () => {
    const { store, clear } = world();
    expect(found(await search({ store, messages: [clear('plage')] }, 'plage'))).toEqual(['plage']);
    expect(getEncryptionService).not.toHaveBeenCalled();
  });

  it('ne laisse ni le mot, ni le clair, ni le chiffré sortir ailleurs que dans le résultat', async () => {
    const { store, sealed } = world();
    const lost = await sealed('plage perdue');
    const kept = await sealed('plage lisible');
    const messages = [kept, { ...lost, encryptionMetadata: { ...(lost.encryptionMetadata as Doc), keyId: 'cle-absente' } }];
    mockLogged.length = 0;

    const { wire, prisma } = await search({ store, messages }, 'plage');

    const journal = JSON.stringify(mockLogged);
    expect(journal).not.toMatch(/plage|lisible|perdue/i);
    expect(journal).not.toContain(String(kept.encryptedContent));
    expect(wire).not.toContain(String(kept.encryptedContent));
    expect(wire).not.toContain(String((kept.encryptionMetadata as Doc).keyId));
    expect(Object.keys(prisma.message)).toEqual(['findMany', 'aggregateRaw']);
    expect(prisma.message.aggregateRaw).toHaveBeenCalled();
    expect(JSON.stringify(prisma.message.aggregateRaw.mock.calls)).not.toMatch(/\$out|\$merge/);
  });
});
