/**
 * #20969 — **`GET /mentions/me` sert `Message.content` sous `isActive: true`
 * NU : ni plancher d'historique, ni bannissement, ni lien d'entrée.**
 *
 * Mesuré par l'audit adversarial de #20897, **contre une affirmation de #20897
 * lui-même** : il justifiait de garder la REMISE plutôt que la MENTIONNABILITÉ
 * en écrivant « vérifié, aucune route ne sert une ligne de mention avec du
 * texte ». Vrai de `src/routes/` ; faux du SERVICE qui alimente cette route.
 *
 * > **Chercher un lecteur par le répertoire où on s'attend à le trouver mesure
 * > la popularité d'un chemin, pas une propriété.**
 *
 * Cette porte est STRICTEMENT plus ouverte que les six de #20916 : celles-ci
 * jugent au moins l'échéance du lien, celle-ci n'en juge aucune — et elle sert
 * le TEXTE.
 *
 * ─── Sa sœur du même fichier est gardée, elle ─────────────────────────────
 *
 * `GET /mentions/messages/:messageId` applique `loadReaderHistoryFloor` et
 * `captureNoticeWithheldFrom` — **et elle ne sert que la LISTE des nommés, pas
 * le texte.** L'asymétrie est le signal : on garde ce qu'on vient d'instruire,
 * pas ce qui porte le secret.
 *
 * ─── Ce que ces témoins exercent, et dans quel sens ils tombent ───────────
 *
 * Les trois populations, chacune par son chemin, sur une liste qui traverse
 * les conversations :
 *
 * | lecteur | ce que les autres portes lui opposent |
 * |---|---|
 * | **lien ÉCHU** | `GET …/messages` le refuse par cette exacte loi ; #20947 et #20966 lui ont fermé les quatre canaux push |
 * | **sous PLANCHER** | ce que le cycle 123 bis et #20100 bis ont fermé sur la bannière |
 * | **actif-et-BANNI** | exclu de `conversation:<id>`, du REST et des trois éventails (#20100) |
 *
 * @jest-environment node
 */
import Fastify, { type FastifyInstance } from 'fastify';
import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';

const mockGetRecentMentionsForUser = jest.fn<any>();
jest.mock('../../../services/MentionService', () => ({
  MentionService: jest.fn().mockImplementation(() => ({
    getRecentMentionsForUser: (...args: any[]) => mockGetRecentMentionsForUser(...args),
    getMentionsForMessage: jest.fn<any>().mockResolvedValue([]),
  })),
}));

jest.mock('../../../middleware/auth', () => ({
  createUnifiedAuthMiddleware: () => async (req: any) => {
    req.authContext = { type: 'registered', userId: USER_ID, hasFullAccess: true };
  },
  isRegisteredUser: () => true,
}));

const USER_ID = '507f1f77bcf86cd799430001';
const CONV_VIVANT = '507f1f77bcf86cd799430010';
const CONV_LIEN_ECHU = '507f1f77bcf86cd799430011';
const CONV_SOUS_PLANCHER = '507f1f77bcf86cd799430012';
const CONV_BANNI = '507f1f77bcf86cd799430013';

const PART_VIVANT = '507f1f77bcf86cd799430020';
const PART_LIEN_ECHU = '507f1f77bcf86cd799430021';
const PART_SOUS_PLANCHER = '507f1f77bcf86cd799430022';

const MSG = (n: number) => `507f1f77bcf86cd79943003${n}`;

const LIEN_ECHU = 'lnk-echu';
const LIEN_VIVANT = 'lnk-vivant';

const JADIS = new Date('2026-11-01T00:00:00.000Z');
const ARRIVEE = new Date('2026-11-20T00:00:00.000Z');
const MAINTENANT = new Date('2026-11-29T12:00:00.000Z');
const PLUS_TARD = new Date('2099-01-01T00:00:00.000Z');

/** Une mention servie par le service, telle que la route la reçoit. */
const mention = (messageId: string, conversationId: string, createdAt: Date) => ({
  id: `men-${messageId}`,
  messageId,
  mentionedAt: createdAt,
  message: {
    id: messageId,
    content: 'le prix client est de 480 k',
    conversationId,
    senderId: '507f1f77bcf86cd799430099',
    createdAt,
    replyToId: null,
    messageType: 'text',
    isEncrypted: false,
    isViewOnce: false,
    isBlurred: false,
    effectFlags: 0,
    expiresAt: null,
    ephemeralDuration: null,
    sender: null,
    conversation: { id: conversationId, title: null, type: 'group' },
  },
});

type Probe = { readerReads: any[] };

async function servedMentions(rows: readonly any[]): Promise<{ ids: string[]; probe: Probe }> {
  const probe: Probe = { readerReads: [] };
  mockGetRecentMentionsForUser.mockResolvedValue(rows);

  const participantRows: Record<string, any> = {
    // Le cas NOMINAL : aucun lien, aucun plancher.
    [CONV_VIVANT]: {
      id: PART_VIVANT, conversationId: CONV_VIVANT, userId: USER_ID, role: 'member',
      joinedAt: JADIS, historyVisibleFrom: null, shareLinkId: null,
      permissions: null, anonymousSession: null, user: { role: 'USER' },
    },
    // Entré par un lien désormais ÉCHU.
    [CONV_LIEN_ECHU]: {
      id: PART_LIEN_ECHU, conversationId: CONV_LIEN_ECHU, userId: USER_ID, role: 'member',
      joinedAt: JADIS, historyVisibleFrom: null, shareLinkId: LIEN_ECHU,
      permissions: null, anonymousSession: null, user: { role: 'USER' },
    },
    // Arrivé APRÈS le message qui le nomme.
    [CONV_SOUS_PLANCHER]: {
      id: PART_SOUS_PLANCHER, conversationId: CONV_SOUS_PLANCHER, userId: USER_ID, role: 'member',
      joinedAt: ARRIVEE, historyVisibleFrom: ARRIVEE, shareLinkId: LIEN_VIVANT,
      permissions: null, anonymousSession: null, user: { role: 'USER' },
    },
    // CONV_BANNI n'a AUCUNE ligne vivante : la clause l'écarte.
  };

  const prisma = {
    message: { findFirst: jest.fn<any>().mockResolvedValue(null), findMany: jest.fn<any>().mockResolvedValue([]) },
    participant: {
      findFirst: jest.fn<any>(async (args: any) => participantRows[args?.where?.conversationId] ?? null),
      findMany: jest.fn<any>(async (args: any) => {
        probe.readerReads.push(args);
        const wanted: string[] = args?.where?.conversationId?.in ?? [];
        return wanted.map((id) => participantRows[id]).filter(Boolean);
      }),
    },
    messageStatusEntry: {
      findMany: jest.fn<any>(async () => []),
      findFirst: jest.fn<any>(async () => null),
    },
    conversationShareLink: {
      findUnique: jest.fn<any>().mockResolvedValue(null),
      findMany: jest.fn<any>(async (args: any) => {
        const wanted: string[] = args?.where?.id?.in ?? [];
        return [
          { id: LIEN_ECHU, isActive: true, expiresAt: JADIS, guestRevocationPendingAt: null, allowViewHistory: true },
          { id: LIEN_VIVANT, isActive: true, expiresAt: PLUS_TARD, guestRevocationPendingAt: null, allowViewHistory: true },
        ].filter((link) => wanted.includes(link.id));
      }),
    },
  } as unknown as PrismaClient;

  const app: FastifyInstance = Fastify({ logger: false });
  app.decorate('prisma', prisma);
  const { default: mentionRoutes } = await import('../../../routes/mentions');
  await app.register(mentionRoutes);
  await app.ready();
  try {
    const res = await app.inject({ method: 'GET', url: '/mentions/me', headers: { authorization: 'Bearer t' } });
    const data = JSON.parse(res.body)?.data ?? [];
    return { ids: data.map((row: any) => row.messageId).sort(), probe };
  } finally {
    await app.close();
  }
}

describe('GET /mentions/me — le PLANCHER et le LIEN, sur la porte qui sert le TEXTE (#20969)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('sert la mention du lecteur dont rien ne le borne — la garde retire un lecteur, pas le canal', async () => {
    const { ids } = await servedMentions([mention(MSG(1), CONV_VIVANT, MAINTENANT)]);

    expect(ids).toEqual([MSG(1)]);
  });

  it('ne sert PAS la mention d’une conversation dont le lien d’entrée est ÉCHU', async () => {
    const { ids } = await servedMentions([
      mention(MSG(1), CONV_VIVANT, MAINTENANT),
      mention(MSG(2), CONV_LIEN_ECHU, MAINTENANT),
    ]);

    expect(ids).toEqual([MSG(1)]);
  });

  it('ne sert PAS la mention d’un message écrit AVANT l’arrivée du lecteur', async () => {
    const { ids } = await servedMentions([
      mention(MSG(1), CONV_VIVANT, MAINTENANT),
      // Écrit AVANT `historyVisibleFrom`, donc sous le plancher de ce lecteur.
      mention(MSG(3), CONV_SOUS_PLANCHER, JADIS),
    ]);

    expect(ids).toEqual([MSG(1)]);
  });

  it('sert la mention d’un message écrit APRÈS l’arrivée, dans la MÊME conversation', async () => {
    const { ids } = await servedMentions([mention(MSG(3), CONV_SOUS_PLANCHER, MAINTENANT)]);

    expect(ids).toEqual([MSG(3)]);
  });

  /**
   * FAIL-CLOSED, et c'est la polarité qui ferme aussi le trou du BANNISSEMENT :
   * une ligne bannie ne passe pas la clause de participation vivante, donc elle
   * est ABSENTE de la lecture — et une conversation sans ligne admise ne sert
   * rien. Sans cette polarité, « pas de ligne » voudrait dire « rien ne
   * s'oppose », donc servirait PLUS.
   */
  it('ne sert RIEN d’une conversation où le lecteur n’a aucune participation admise', async () => {
    const { ids } = await servedMentions([
      mention(MSG(1), CONV_VIVANT, MAINTENANT),
      mention(MSG(4), CONV_BANNI, MAINTENANT),
    ]);

    expect(ids).toEqual([MSG(1)]);
  });

  /**
   * LA PROJECTION — un double Prisma rend ce qu'on lui dit quel que soit son
   * `select`, donc aucun témoin de comportement ne peut voir une colonne
   * manquante. En production elle vaut `undefined` : « sans lien » (donc admis,
   * #20906 C1) et « sans plancher » (donc tout l'historique).
   */
  it('demande les colonnes du PLANCHER et du LIEN sur la lecture du lecteur', async () => {
    const { probe } = await servedMentions([mention(MSG(1), CONV_VIVANT, MAINTENANT)]);

    const select = probe.readerReads[0]?.select ?? {};
    expect(select.historyVisibleFrom).toBe(true);
    expect(select.joinedAt).toBe(true);
    expect(select.shareLinkId).toBe(true);
    expect(select.userId).toBe(true);
  });

  it('une liste VIDE n’ouvre aucune lecture de lecteur', async () => {
    const { probe } = await servedMentions([]);

    expect(probe.readerReads).toEqual([]);
  });
});
