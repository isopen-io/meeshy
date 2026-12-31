/**
 * CHERCHER UN MOT LU DANS SA LANGUE, SUR UN MONGODB RÉEL (#26457).
 *
 * La recherche ne lisait les traductions que des deux cents messages les plus
 * récents : un mot traduit plus haut dans le fil n'existait pas, et la réponse
 * disait qu'il n'y avait rien d'autre.
 *
 * @jest-environment node
 */
import { it, expect, beforeAll, afterAll, jest } from '@jest/globals';
import Fastify from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { describeWithMongod, startReplicaSet, type ReplicaSet } from '../../helpers/mongod-suite';
import { createGatewayPrisma } from '../../../utils/gateway-prisma';
import { resolveSearchMessageIds } from '../../../routes/conversations/messages-list-views';
import { aliveForReader } from '../../../services/messaging/searchVisibleRows';
import { registerMessageSearchRoute } from '../../../routes/conversations/messages-search';
import { messageKeysetWindow, withKeysetWindow } from '../../../routes/conversations/messages-cursor-window';
import { NO_PERSONAL_HIDING, type PersonalHistoryHiding } from '../../../services/personalHistoryFilter';

// Le harnais remplace le client par un bouchon : ce témoin exige le vrai, celui que la passerelle ouvre.
jest.mock('@meeshy/shared/prisma/client', () => jest.requireActual('../../../../../../packages/shared/prisma/client'));

jest.setTimeout(120_000);

const id = (family: number, n: number): string => `${family.toString(16).padStart(4, '0')}${n.toString(16).padStart(20, '0')}`;
const START = Date.parse('2026-12-01T00:00:00.000Z');
const at = (n: number): Date => new Date(START + n * 1000);

describeWithMongod('la recherche dans les traductions', () => {
  const configured = process.env.DATABASE_URL;
  let mongo: ReplicaSet;
  let prisma: PrismaClient;

  beforeAll(async () => {
    mongo = await startReplicaSet();
    process.env.DATABASE_URL = mongo.url('recherche');
    prisma = createGatewayPrisma();
  });

  afterAll(async () => {
    await prisma?.$disconnect();
    await mongo?.stop();
    if (configured === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = configured;
  });

  type Written = { readonly translations?: unknown; readonly content?: string; readonly at?: Date } & Record<string, unknown>;

  /** Un fil de `count` messages, tous traduits sans le mot ; `written` en remplace quelques-uns, par rang. */
  const thread = async (n: number, count: number, written: Readonly<Record<number, Written>>): Promise<string> => {
    const conversationId = id(2, n);
    await prisma.message.createMany({ data: Array.from({ length: count }, (_, m) => {
      const { at: writtenAt, ...own } = written[m] ?? {};
      return {
        id: id(16 + n, m), conversationId, senderId: id(3, 1), content: 'hello', originalLanguage: 'en', deletedAt: null, createdAt: writtenAt ?? at(m),
        translations: { fr: { text: 'bonjour' } }, ...own,
      };
    }) as never });
    return conversationId;
  };
  const rank = (messageId: string): number => Number.parseInt(messageId.slice(4), 16);
  const search = async (conversationId: string, term: string, more: { readonly base?: Record<string, unknown>; readonly hiding?: PersonalHistoryHiding; readonly wanted?: number } = {}) =>
    (await resolveSearchMessageIds(prisma, {
      conversationId, base: { conversationId, deletedAt: null, ...more.base }, hiding: more.hiding ?? NO_PERSONAL_HIDING, served: aliveForReader(prisma, undefined), term, wanted: more.wanted ?? 21,
    })).ids.map(rank);
  const fr = (text: string) => ({ translations: { fr: { text } } });

  it('trouve le mot où qu’il soit dans le fil, le plus récent d’abord', async () => {
    const conversationId = await thread(1, 1000, { 5: fr('un zygomatique'), 99: fr('Zygomatique !'), 640: { content: 'zygomatique' }, 949: fr('le zygomatique') });

    expect(await search(conversationId, 'zygomatique')).toEqual([949, 640, 99, 5]);
  });

  it('ne rend rien de ce que ce lecteur ne doit pas lire', async () => {
    const mot = fr('zygomatique');
    const conversationId = await thread(2, 400, {
      10: mot, 60: mot, 70: { ...mot, deletedAt: new Date() }, 80: { ...mot, isViewOnce: true }, 90: mot, 100: mot, 110: { translations: { fr: { text: 'zygomatique', isEncrypted: true } } },
    });

    expect(await search(conversationId, 'zygomatique', { base: { createdAt: { gte: at(50) } }, hiding: { clearHistoryBefore: null, hiddenMessageIds: [id(18, 90)] } })).toEqual([100, 60]);
    expect(await search(conversationId, 'zygomatique', { hiding: { clearHistoryBefore: at(95), hiddenMessageIds: [] } })).toEqual([100]);
  });

  it('reprend sous le curseur de la page', async () => {
    const conversationId = await thread(3, 400, { 10: fr('zygomatique'), 60: fr('zygomatique'), 100: fr('zygomatique') });
    const base = withKeysetWindow({}, messageKeysetWindow({ field: 'createdAt', side: 'lower', value: at(100), id: id(19, 100) }));

    expect(await search(conversationId, 'zygomatique', { base })).toEqual([60, 10]);
  });

  it('range par `id` les messages de la même milliseconde, comme la page qui les sert', async () => {
    const conversationId = await thread(8, 6, { 1: { content: 'zygomatique', at: at(0) }, 2: { ...fr('zygomatique'), at: at(0) }, 3: { content: 'zygomatique', at: at(0) }, 4: { ...fr('zygomatique'), at: at(0) } });

    expect(await search(conversationId, 'zygomatique')).toEqual([4, 3, 2, 1]);
  });

  it('page après page, rend chaque message d’un même instant une seule fois', async () => {
    const conversationId = await thread(9, 6, Object.fromEntries(Array.from({ length: 6 }, (_, m) => [m, { ...fr('zygomatique'), at: at(0) }])));
    const page = async (from?: number) => (await search(conversationId, 'zygomatique', {
      wanted: 3, base: from === undefined ? {} : withKeysetWindow({}, messageKeysetWindow({ field: 'createdAt', side: 'lower', value: at(0), id: id(25, from) })),
    })).slice(0, 3);

    expect([await page(), await page(3)]).toEqual([[5, 4, 3], [2, 1, 0]]);
  });

  it('un instant plus long qu’une lecture se parcourt en entier, dans l’ordre', async () => {
    const conversationId = await thread(11, 260, Object.fromEntries(Array.from({ length: 260 }, (_, m) => [m, { ...fr('zygomatique'), at: at(m < 250 ? 0 : m) }])));

    expect(await search(conversationId, 'zygomatique', { wanted: 300 })).toEqual(Array.from({ length: 260 }, (_, n) => 259 - n));
  });

  it('ne fouille que la fenêtre demandée : la reprise vers l’avant ne relit pas le reste du fil', async () => {
    const conversationId = await thread(7, 1000, Object.fromEntries(Array.from({ length: 1000 }, (_, m) => [m, fr('zygomatique')])));
    const aggregateRaw = jest.spyOn(prisma.message, 'aggregateRaw');

    const found = await search(conversationId, 'zygomatique', { base: { createdAt: { gte: at(3), gt: at(990) } } });
    const passes = aggregateRaw.mock.calls.filter(([args]) => JSON.stringify(args).includes('$anyElementTrue')).length;
    aggregateRaw.mockRestore();

    expect(found).toEqual([999, 998, 997, 996, 995, 994, 993, 992, 991]);
    expect(passes).toBe(1);
  });

  it('continue tant que la page n’est pas pleine, même quand les premiers trouvés lui sont cachés ou datent de la même milliseconde', async () => {
    const conversationId = await thread(4, 700, Object.fromEntries(Array.from({ length: 650 }, (_, m) => [m, { ...fr('zygomatique'), at: at(m < 400 ? 0 : m) }])));
    const hidden = Array.from({ length: 250 }, (_, n) => id(20, 400 + n));

    const found = await search(conversationId, 'zygomatique', { hiding: { clearHistoryBefore: null, hiddenMessageIds: hidden }, wanted: 330 });

    expect(new Set(found).size).toBe(330);
    expect(found.every((m) => m < 400)).toBe(true);
  });

  it.each([
    ['a.b', 'xa.bx', 'xacbx'],
    ['$100', 'pour $100', 'pour 100'],
    ['(ok', 'bien (ok)', 'bien ok'],
    ['été', 'L’ÉTÉ', 'ete'],
    ['привет', 'Привет всем', 'пока'],
    ['\\d', 'le \\d', 'le 5'],
    ['c++', 'du C++ moderne', 'prix (TTC) 12'],
    [':)', 'à demain :)', 'à demain :('],
    ['voir ?', 'on va voir ?', 'on va voir'],
    ['a\0b', 'xa\0bx', 'xabx'],
  ])('« %s » se cherche tel quel, sans égard à la casse', async (term, present, absent) => {
    const n = 100 + [...term].reduce((sum, letter) => sum + letter.codePointAt(0)!, 0);
    const conversationId = await thread(n, 230, { 3: fr(present), 4: fr(absent), 5: { content: present }, 6: { content: absent } });

    expect(await search(conversationId, term)).toEqual([5, 3]);
  });

  it('lit chaque forme de traduction, et une forme inattendue n’arrête pas la recherche', async () => {
    const conversationId = await thread(5, 240, {
      1: { translations: { fr: { content: 'zygomatique' } } },
      2: { translations: { fr: 'zygomatique' } },
      3: { translations: { es: { text: 'nada' }, fr: { text: 'zygomatique' } } },
      4: { translations: ['zygomatique'] },
      5: { translations: 'zygomatique' },
      6: { translations: { fr: { text: 12 }, es: null } },
      7: { translations: {} },
    });

    expect(await search(conversationId, 'zygomatique')).toEqual([4, 3, 2, 1]);
  });

  it('un mot absent rend une liste vide', async () => {
    expect(await search(await thread(6, 30, {}), 'zygomatique')).toEqual([]);
    expect(await search(id(2, 999), 'zygomatique')).toEqual([]);
  });

  describe('par l’adresse des binaires installés, GET …/messages/search', () => {
    const READER = id(4, 1);

    const ask = async (conversationId: string, query: string): Promise<{ readonly found: number[]; readonly next: string | null }> => {
      const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
      registerMessageSearchRoute(app, prisma, async (request: { authContext?: unknown }) => {
        request.authContext = { type: 'registered', isAuthenticated: true, isAnonymous: false, userId: READER, registeredUser: { id: READER, role: 'USER' } };
      });
      const response = await app.inject({ method: 'GET', url: `/conversations/${conversationId}/messages/search?${query}` });
      await app.close();
      expect(response.statusCode).toBe(200);
      const { data, cursorPagination } = response.json() as { data: ReadonlyArray<{ readonly id: string }>; cursorPagination: { readonly nextCursor: string | null } };
      return { found: data.map((message) => rank(message.id)), next: cursorPagination.nextCursor };
    };
    const readerSitsIn = async (n: number, more: Record<string, unknown> = {}) => {
      await prisma.conversation.create({ data: { id: id(2, n), identifier: `recherche-${n}`, type: 'group' } });
      await prisma.participant.create({ data: { id: id(5, n), conversationId: id(2, n), userId: READER, type: 'user', displayName: 'Lecteur', role: 'member', permissions: {}, ...more } as never });
    };

    beforeAll(async () => {
      await prisma.user.create({ data: { id: READER, username: 'lecteur', displayName: 'Lecteur', firstName: 'L', lastName: 'L', email: 'lecteur@exemple.test', password: 'x', systemLanguage: 'fr', regionalLanguage: 'fr' } as never });
      await prisma.participant.create({ data: { id: id(3, 1), conversationId: id(2, 999), type: 'user', displayName: 'Autrice', role: 'member', permissions: {} } as never });
    });

    it('trouve une traduction où qu’elle soit dans le fil, page après page', async () => {
      const conversationId = await thread(20, 400, { 5: fr('un zygomatique'), 60: fr('zygomatique'), 90: { content: 'zygomatique' }, 390: fr('zygomatique') });
      await readerSitsIn(20);

      const first = await ask(conversationId, 'q=zygomatique&limit=2');
      expect(first.found).toEqual([390, 90]);
      expect(await ask(conversationId, `q=zygomatique&limit=2&cursor=${first.next}`)).toEqual({ found: [60, 5], next: null });
    });

    it('ne rend ni ce que le lecteur a effacé, ni une traduction protégée', async () => {
      const mot = fr('zygomatique');
      const conversationId = await thread(21, 400, { 5: mot, 60: { ...mot, isViewOnce: true }, 90: mot, 100: { ...mot, deletedAt: new Date() }, 110: mot });
      await readerSitsIn(21);
      await prisma.userMessageDeletion.create({ data: { userId: READER, messageId: id(37, 90) } as never });

      expect((await ask(conversationId, 'q=zygomatique')).found).toEqual([110, 5]);
    });
  });
});
