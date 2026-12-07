/**
 * L'anneau « Liens » du tableau de bord (#19574) — **un compteur de messages
 * qui contiennent un lien, pas de positions**.
 *
 * Le seul compteur que les clients branchaient sur l'anneau était
 * `contentTypes.location` : « Liens : 3 » pour trois positions partagées, « 0 »
 * dans une conversation pleine d'URL. L'agrégat ne calculait aucun compteur de
 * liens.
 *
 * Trois chemins doivent dire la même chose, sinon le compteur saute au premier
 * recalcul : le pli (recalcul et fenêtre planchéisée), l'incrément à l'envoi,
 * et les ajustements d'édition / suppression.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import Fastify, { type FastifyRequest } from 'fastify';

const mockResolveConversationId = jest.fn<any>();
jest.mock('../../../utils/conversation-id-cache', () => ({
  resolveConversationId: (...args: unknown[]) => mockResolveConversationId(...args),
}));

const mockCanAccessConversation = jest.fn<any>();
jest.mock('../../../routes/conversations/utils/access-control', () => ({
  ...(jest.requireActual('../../../routes/conversations/utils/access-control') as Record<string, unknown>),
  canAccessConversation: (...args: unknown[]) => mockCanAccessConversation(...args),
}));

import { registerStatsRoutes } from '../../../routes/conversations/stats';
import { ConversationMessageStatsService } from '../../../services/ConversationMessageStatsService';
import {
  foldMessageStats,
  mergeFoldedStats,
  shapeMessageStats,
  type FoldableMessage,
} from '../../../services/conversations/messageStatsAggregate';
import { messageHasLink } from '../../../services/conversations/messageLinkDetection';

const CONV_ID = '507f1f77bcf86cd799439022';
const SENDER = '507f1f77bcf86cd799439033';
const NOW = new Date('2026-11-08T10:00:00.000Z');

const message = (over: Partial<FoldableMessage> = {}): FoldableMessage => ({
  content: 'bonjour',
  senderId: SENDER,
  createdAt: NOW,
  originalLanguage: 'fr',
  messageType: 'text',
  sender: { userId: SENDER },
  attachments: [],
  ...over,
});

describe('messageHasLink', () => {
  it.each([
    ['une URL https', 'regarde https://meeshy.me/join/abc ça vaut le coup', true],
    ['une URL http', 'http://exemple.org', true],
    ['une URL entre chevrons', 'voir <https://exemple.org/a?b=1>', true],
    ['un lien markdown', '[le site](https://exemple.org)', true],
    ['un lien court de suivi m+token', 'cliquez m+Ab3xQz', true],
    ['une adresse www. sans schéma (la bulle la dessine en lien)', 'rdv sur www.meeshy.me/join', true],
    ['un lien dans un gras', '**vois https://meeshy.me**', true],
    ['du texte sans lien', 'on se voit demain à 18h', false],
    ['un e-mail n’est pas un lien', 'écris-moi à alix@exemple.org', false],
    ['un mot qui finit par m+ n’est pas un lien court', 'am+abc', false],
    ['un contenu vide', '', false],
  ])('%s', (_label, content, expected) => {
    expect(messageHasLink(content)).toBe(expected);
  });
});

describe('le pli compte les messages qui contiennent un lien (#19574)', () => {
  it('un message avec URL incrémente le compteur de liens', () => {
    const folded = foldMessageStats([message({ content: 'https://exemple.org' }), message()]);
    expect(folded.linkCount).toBe(1);
  });

  it('une LOCALISATION n’incrémente pas le compteur de liens, même si son contenu porte une URL de carte', () => {
    const folded = foldMessageStats([
      message({ content: 'https://maps.example.org/?q=48.85,2.35', messageType: 'location' }),
    ]);
    expect(folded.linkCount).toBe(0);
    expect(folded.locationCount).toBe(1);
  });

  it('un message qui porte DEUX URL compte pour UN message', () => {
    const folded = foldMessageStats([message({ content: 'https://a.example.org et https://b.example.org' })]);
    expect(folded.linkCount).toBe(1);
  });

  it('le recollement des pages somme le compteur', () => {
    const pageA = foldMessageStats([message({ content: 'https://a.example.org' })]);
    const pageB = foldMessageStats([message({ content: 'https://b.example.org' }), message({ content: 'https://c.example.org' })]);
    expect(mergeFoldedStats([pageA, pageB]).linkCount).toBe(3);
  });

  it('la charge servie expose `contentTypes.link` à côté de `location`, sans retirer aucun champ', () => {
    const shaped = shapeMessageStats({
      conversationId: CONV_ID,
      textMessages: 4,
      imageCount: 0,
      audioCount: 0,
      videoCount: 0,
      fileCount: 0,
      locationCount: 3,
      linkCount: 7,
      participantStats: {},
      dailyActivity: {},
      hourlyDistribution: {},
      languageDistribution: {},
    }) as { contentTypes: Record<string, number> };
    expect(shaped.contentTypes).toMatchObject({ text: 4, location: 3, link: 7 });
  });

  it('une ligne ancienne sans compteur ne sert PAS `link` : « non suivi » n’est pas « zéro lien »', () => {
    const shaped = shapeMessageStats({ conversationId: CONV_ID, participantStats: {}, dailyActivity: {}, hourlyDistribution: {}, languageDistribution: {} }) as {
      contentTypes: Record<string, unknown>;
    };
    expect(shaped.contentTypes).not.toHaveProperty('link');
  });
});

function makePrisma(row: Record<string, unknown> | null) {
  const update = jest.fn<any>().mockResolvedValue({});
  const upsert = jest.fn<any>().mockImplementation(async (args: any) => ({ conversationId: CONV_ID, ...args.update }));
  return {
    update,
    upsert,
    prisma: {
      conversationMessageStats: { findUnique: jest.fn<any>().mockResolvedValue(row), update, upsert },
      message: { findMany: jest.fn<any>().mockResolvedValue([message({ content: 'https://a.example.org' })]) },
    },
  };
}

const baseRow = (over: Record<string, unknown> = {}) => ({
  conversationId: CONV_ID,
  totalMessages: 5,
  totalWords: 10,
  totalCharacters: 50,
  textMessages: 5,
  imageCount: 0,
  audioCount: 0,
  videoCount: 0,
  fileCount: 0,
  locationCount: 0,
  linkCount: 2,
  participantStats: {},
  dailyActivity: {},
  hourlyDistribution: {},
  languageDistribution: {},
  updatedAt: NOW,
  ...over,
});

describe('les chemins incrémentaux tiennent le compteur de liens (#19574)', () => {
  let service: ConversationMessageStatsService;
  beforeEach(() => {
    service = Object.create(ConversationMessageStatsService.prototype) as ConversationMessageStatsService;
    Object.assign(service, {
      cache: new Map(),
      flooredCache: new Map(),
      recomputing: new Map(),
      backfilling: new Map(),
      ttlMs: 1000,
      maxFlooredWindows: 32,
    });
  });

  it('un message avec URL incrémente linkCount à l’envoi', async () => {
    const { prisma, update } = makePrisma(baseRow());
    await service.onNewMessage(prisma as never, CONV_ID, SENDER, 'https://exemple.org', [], 'fr');
    expect(update.mock.calls[0][0].data.linkCount).toEqual({ increment: 1 });
  });

  it('un message sans URL ne touche pas linkCount', async () => {
    const { prisma, update } = makePrisma(baseRow());
    await service.onNewMessage(prisma as never, CONV_ID, SENDER, 'bonjour', [], 'fr');
    expect(update.mock.calls[0][0].data.linkCount).toBeUndefined();
  });

  it('une localisation à l’envoi n’incrémente pas linkCount', async () => {
    const { prisma, update } = makePrisma(baseRow());
    await service.onNewMessage(prisma as never, CONV_ID, SENDER, 'https://maps.example.org/?q=1,2', [], 'fr', 'location');
    expect(update.mock.calls[0][0].data.linkCount).toBeUndefined();
    expect(update.mock.calls[0][0].data.locationCount).toEqual({ increment: 1 });
  });

  it('une ligne ANTÉRIEURE au compteur n’est pas incrémentée sur du vide : le reste de l’envoi se fait, sans recalcul', async () => {
    const { prisma, update, upsert } = makePrisma(baseRow({ linkCount: null }));
    await service.onNewMessage(prisma as never, CONV_ID, SENDER, 'https://exemple.org', [], 'fr');
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0][0].data.linkCount).toBeUndefined();
    expect(update.mock.calls[0][0].data.totalMessages).toEqual({ increment: 1 });
    expect(upsert).not.toHaveBeenCalled();
  });

  it('supprimer un message avec URL décrémente linkCount', async () => {
    const { prisma, update } = makePrisma(baseRow());
    await service.onMessageDeleted(prisma as never, CONV_ID, SENDER, 'https://exemple.org', [], 'text');
    expect(update.mock.calls[0][0].data.linkCount).toEqual({ decrement: 1 });
  });

  it('supprimer sur une ligne antérieure au compteur ne décrémente pas du vide', async () => {
    const { prisma, update } = makePrisma(baseRow({ linkCount: null }));
    await service.onMessageDeleted(prisma as never, CONV_ID, SENDER, 'https://exemple.org', [], 'text');
    expect(update.mock.calls[0][0].data.linkCount).toBeUndefined();
  });

  it('éditer un texte pour y ajouter une URL incrémente, pour la retirer décrémente, pour la garder ne bouge pas', async () => {
    const cases: Array<[string, string, unknown]> = [
      ['sans lien', 'https://exemple.org', { increment: 1 }],
      ['https://exemple.org', 'sans lien', { increment: -1 }],
      ['https://a.example.org', 'https://b.example.org', undefined],
    ];
    for (const [oldContent, newContent, expected] of cases) {
      const { prisma, update } = makePrisma(baseRow());
      await service.onMessageEdited(prisma as never, CONV_ID, SENDER, oldContent, newContent);
      expect(update.mock.calls[0][0].data.linkCount).toEqual(expected);
    }
  });

  it('une ligne ancienne SANS compteur se sert telle quelle : ni recalcul, ni lecture des messages, ni « 0 lien » inventé', async () => {
    const { prisma, upsert } = makePrisma(baseRow({ linkCount: null }));
    const stats = (await service.getStats(prisma as never, CONV_ID)) as { contentTypes: Record<string, number> };
    expect(upsert).not.toHaveBeenCalled();
    expect(prisma.message.findMany).not.toHaveBeenCalled();
    expect(stats.contentTypes).not.toHaveProperty('link');
    expect(stats.contentTypes.text).toBe(5);
  });

  it('le recalcul autoritatif LIT PAR PAGES (take) et trois recalculs concurrents ne lisent qu’UNE fois', async () => {
    const { prisma } = makePrisma(null);
    await Promise.all([1, 2, 3].map(() => service.recompute(prisma as never, CONV_ID)));
    expect(prisma.message.findMany).toHaveBeenCalledTimes(1);
    expect(typeof (prisma.message.findMany.mock.calls[0][0] as { take?: number }).take).toBe('number');
  });

  it('une ligne ABSENTE se calcule à la lecture, une fois, même sous lecteurs concurrents', async () => {
    const { prisma, upsert } = makePrisma(null);
    await Promise.all([1, 2, 3].map(() => service.getStats(prisma as never, CONV_ID)));
    expect(upsert).toHaveBeenCalledTimes(1);
  });
});

describe('backfillLinkCount amorce la ligne ancienne sans rien écraser (#19574)', () => {
  let service: ConversationMessageStatsService;
  beforeEach(() => {
    service = Object.create(ConversationMessageStatsService.prototype) as ConversationMessageStatsService;
    Object.assign(service, {
      cache: new Map(),
      flooredCache: new Map(),
      recomputing: new Map(),
      backfilling: new Map(),
      ttlMs: 1000,
      maxFlooredWindows: 32,
    });
  });

  const withUpdateMany = (row: Record<string, unknown> | null, pages: Array<Array<Record<string, unknown>>>) => {
    const updateMany = jest.fn<any>().mockResolvedValue({ count: 1 });
    const findMany = jest.fn<any>();
    pages.forEach((page) => findMany.mockResolvedValueOnce(page));
    findMany.mockResolvedValue([]);
    return {
      updateMany,
      findMany,
      prisma: {
        conversationMessageStats: { findUnique: jest.fn<any>().mockResolvedValue(row), updateMany },
        message: { findMany },
      },
    };
  };
  const msg = (id: string, content: string, messageType = 'text') => ({ id, content, messageType });

  it('compte les liens page par page et n’écrit QUE linkCount, sous compare-and-set', async () => {
    const full = Array.from({ length: 500 }, (_, i) => msg(`a${i}`, i % 2 === 0 ? 'https://a.example.org' : 'rien'));
    const { prisma, updateMany, findMany } = withUpdateMany(baseRow({ linkCount: null }), [full, [msg('z', 'www.meeshy.me/join'), msg('l', 'https://x.org', 'location')]]);
    const written = await service.backfillLinkCount(prisma as never, CONV_ID);
    expect(written).toBe(251);
    expect(findMany).toHaveBeenCalledTimes(2);
    expect(findMany.mock.calls[1][0]).toMatchObject({ cursor: { id: 'a499' }, skip: 1 });
    expect(updateMany).toHaveBeenCalledTimes(1);
    const args = updateMany.mock.calls[0][0];
    expect(args.data).toEqual({ linkCount: 251 });
    expect(JSON.stringify(args.where)).toContain('isSet');
  });

  it('une ligne qui porte déjà le compteur n’est pas relue ni réécrite (idempotent)', async () => {
    const { prisma, updateMany, findMany } = withUpdateMany(baseRow({ linkCount: 4 }), []);
    expect(await service.backfillLinkCount(prisma as never, CONV_ID)).toBeNull();
    expect(findMany).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('trois passages concurrents ne lisent la conversation qu’une fois', async () => {
    const { prisma, findMany } = withUpdateMany(baseRow({ linkCount: null }), [[msg('a', 'https://a.org')]]);
    await Promise.all([1, 2, 3].map(() => service.backfillLinkCount(prisma as never, CONV_ID)));
    expect(findMany).toHaveBeenCalledTimes(1);
  });
});

describe('la fenêtre planchéisée compte les liens de sa fenêtre non vide (#19574)', () => {
  it('deux messages à lien, une localisation et un message sans lien ⇒ link = 2', async () => {
    const service = Object.create(ConversationMessageStatsService.prototype) as ConversationMessageStatsService;
    Object.assign(service, { cache: new Map(), flooredCache: new Map(), recomputing: new Map(), backfilling: new Map(), ttlMs: 1000, maxFlooredWindows: 32 });
    const { prisma } = makePrisma(null);
    prisma.message.findMany.mockResolvedValue([
      message({ content: 'https://a.example.org' }),
      message({ content: 'rdv www.meeshy.me/join' }),
      message({ content: 'https://maps.example.org/x', messageType: 'location' }),
      message({ content: 'bonjour' }),
    ]);
    const stats = (await service.getStatsUnderFloor(prisma as never, CONV_ID, new Date('2026-11-01T00:00:00Z'))) as {
      contentTypes: Record<string, number>;
    };
    expect(stats.contentTypes.link).toBe(2);
    expect(stats.contentTypes.location).toBe(1);
  });
});

describe('GET /conversations/:id/stats sert contentTypes.link (#19574)', () => {
  it('le compteur de liens sort sur le fil, à côté de location — sans retirer aucun champ', async () => {
    mockResolveConversationId.mockResolvedValue(CONV_ID);
    mockCanAccessConversation.mockResolvedValue(true);
    const { prisma } = makePrisma(baseRow({ locationCount: 3, linkCount: 7 }));
    Object.assign(prisma, {
      participant: {
        findFirst: jest.fn<any>().mockResolvedValue({ id: 'participant-reader', role: 'member', joinedAt: new Date('2026-01-01T00:00:00.000Z') }),
        findMany: jest.fn<any>().mockResolvedValue([]),
      },
      conversation: { findUnique: jest.fn<any>().mockResolvedValue({ encryptionMode: null }) },
      conversationShareLink: { findUnique: jest.fn<any>(), findMany: jest.fn<any>().mockResolvedValue([]) },
      userConversationPreferences: { findFirst: jest.fn<any>().mockResolvedValue(null) },
      userMessageDeletion: { findMany: jest.fn<any>().mockResolvedValue([]) },
      user: { findMany: jest.fn<any>().mockResolvedValue([]) },
    });
    const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    registerStatsRoutes(app, prisma as never, (async (req: FastifyRequest) => {
      (req as any).authContext = { type: 'user', isAuthenticated: true, isAnonymous: false, userId: SENDER };
    }) as never);
    await app.ready();
    try {
      const res = await app.inject({ method: 'GET', url: `/conversations/${CONV_ID}/stats` });
      expect(res.statusCode).toBe(200);
      expect(res.json().data.contentTypes).toEqual({
        text: 5,
        image: 0,
        audio: 0,
        video: 0,
        file: 0,
        location: 3,
        link: 7,
      });
    } finally {
      await app.close();
    }
  });
});
