/**
 * #20971 — **`GET /mentions/me` sert le texte au porteur d'une DEMANDE DE
 * MESSAGE en attente, que les trois autres canaux de la mention taisent.**
 *
 * ─── Ce que ce lot corrige, et ce qu'il NE prétend PAS corriger ────────────
 *
 * #20971 range cette population parmi « ceux qui n'ont pas le droit de LIRE le
 * message ». **Mesuré en livrant : c'est faux, et la nuance décide du
 * registre.** Une demande en attente n'interdit pas la lecture — c'est tout le
 * contraire : la BOÎTE DE DEMANDES existe pour que le destinataire voie la
 * conversation (médias floutés, texte visible) et puisse « Répondre », ce qui
 * vaut accord (#16053). Aucune route de fil ne porte de refus sur
 * `messageRequestAt` (mesuré sur `routes/conversations/`).
 *
 * Le défaut n'est donc pas une FUITE de texte : c'est une incohérence de
 * CANAL (dimension 6). La loi de #14107 est que la demande en attente ne
 * **sonne** pas — « son destinataire la découvre dans sa boîte de demandes, ni
 * bannière, ni mention, ni réponse ne la lui annoncent ». La boîte aux
 * mentions est un canal d'ANNONCE en mode PULL : elle sort la demande de sa
 * boîte et la pose dans la liste des choses qui réclament l'attention du
 * destinataire, ce que les trois canaux PUSH refusent sur le même message.
 *
 * Et pour une demande CONTENUE (RG-21, vers un mineur), la règle écrite est
 * littéralement « aucune notification ni mention » : là, le canal PULL
 * contredit une règle NOMMÉE, pas seulement ses jumeaux.
 *
 * | canal | la demande en attente |
 * |---|---|
 * | notification push + e-mail | TAIT (`pendingRequestUserIds`, #14107) |
 * | `mention:created` (socket), envoi et édition | TAIT (#17074, #20897) |
 * | `GET /mentions/me` (PULL) | **annonçait** — ce lot |
 *
 * ─── Pourquoi la clause, et pas un filtre sur les lignes déjà lues ────────
 *
 * `pendingRequestUserIds` répond « quels UTILISATEURS taire dans UNE
 * conversation ». Ici le lecteur est UN, sur PLUSIEURS conversations : son
 * `User.id` entrerait dans l'ensemble dès qu'une SEULE de ses conversations
 * porte une demande, et toutes ses mentions tomberaient. **Le prédicat partagé
 * a la bonne règle et la mauvaise granularité**, et l'employer ici aurait rendu
 * un témoin vert pour une raison fausse.
 *
 * La clause partagée, elle, a exactement la bonne : `viewerRequestClause`
 * (`services/messaging/messageRequests.ts`) est ce que
 * `GET /conversations?requests=exclude` pose pour retirer les demandes de la
 * liste PRINCIPALE — la même question, par ligne.
 *
 * ⚠️ **Elle passe par `AND`, et c'est obligatoire** : `viewerRequestClause`
 * porte une clé `OR` et `PARTICIPATION_VIVANTE` aussi (`unsetOrNull`). Les
 * étaler côte à côte ferait gagner la seconde en SILENCE, donc retirerait la
 * garde de bannissement que #20969 vient de poser. Le témoin du banni de ce
 * fichier est là pour ça.
 *
 * @jest-environment node
 */
import Fastify, { type FastifyInstance } from 'fastify';
import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { matchesMongoWhere, type MongoDocument } from '../../helpers/mongo-where';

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
const CONV_DEMANDE = '507f1f77bcf86cd799430014';
const CONV_DEMANDE_REPONDUE = '507f1f77bcf86cd799430015';
const CONV_BANNI = '507f1f77bcf86cd799430013';

const MSG = (n: number) => `507f1f77bcf86cd79943003${n}`;

const JADIS = new Date('2026-11-01T00:00:00.000Z');
const MAINTENANT = new Date('2026-11-29T12:00:00.000Z');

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
    conversation: { id: conversationId, title: null, type: 'direct' },
  },
});

/**
 * Les quatre lignes de participation du lecteur. **Le double ÉVALUE la clause
 * reçue** (`matchesMongoWhere`) : une ligne n'est écartée que parce que le
 * `where` l'écarte, jamais parce que la fixture a omis de la fabriquer.
 */
const participantRows: Record<string, any> = {
  [CONV_VIVANT]: {
    id: '507f1f77bcf86cd799430020', conversationId: CONV_VIVANT, userId: USER_ID, role: 'member',
    joinedAt: JADIS, historyVisibleFrom: null, shareLinkId: null,
    permissions: null, anonymousSession: null, user: { role: 'USER' },
    isActive: true, bannedAt: null,
  },
  // La DEMANDE en attente : la date est posée, personne n'a encore accepté.
  [CONV_DEMANDE]: {
    id: '507f1f77bcf86cd799430024', conversationId: CONV_DEMANDE, userId: USER_ID, role: 'member',
    joinedAt: JADIS, historyVisibleFrom: null, shareLinkId: null,
    permissions: null, anonymousSession: null, user: { role: 'USER' },
    isActive: true, bannedAt: null,
    messageRequestAt: MAINTENANT, messageRequestRisk: 0, messageRequestFromId: '507f1f77bcf86cd799430099',
  },
  // RÉPONDUE : `messageRequestAt` est effacé, `messageRequestFromId` reste.
  // Répondre vaut accord (#16053) — ce lecteur n'est PAS taisible.
  [CONV_DEMANDE_REPONDUE]: {
    id: '507f1f77bcf86cd799430025', conversationId: CONV_DEMANDE_REPONDUE, userId: USER_ID, role: 'member',
    joinedAt: JADIS, historyVisibleFrom: null, shareLinkId: null,
    permissions: null, anonymousSession: null, user: { role: 'USER' },
    isActive: true, bannedAt: null,
    messageRequestAt: null, messageRequestRisk: null, messageRequestFromId: '507f1f77bcf86cd799430099',
  },
  // ACTIF-ET-BANNI, sans aucune colonne de demande : le document d'un
  // participant qui n'en a jamais eu n'a PAS la colonne. Ce témoin garde la
  // composition `AND` — si la clause de demande écrasait l'`OR` de
  // `PARTICIPATION_VIVANTE`, ce lecteur repasserait.
  [CONV_BANNI]: {
    id: '507f1f77bcf86cd799430023', conversationId: CONV_BANNI, userId: USER_ID, role: 'member',
    joinedAt: JADIS, historyVisibleFrom: null, shareLinkId: null,
    permissions: null, anonymousSession: null, user: { role: 'USER' },
    isActive: true, bannedAt: JADIS,
  },
};

async function servedMentions(rows: readonly any[]): Promise<string[]> {
  mockGetRecentMentionsForUser.mockResolvedValue(rows);

  const prisma = {
    message: { findFirst: jest.fn<any>().mockResolvedValue(null), findMany: jest.fn<any>().mockResolvedValue([]) },
    participant: {
      findFirst: jest.fn<any>(async (args: any) => participantRows[args?.where?.conversationId] ?? null),
      findMany: jest.fn<any>(async (args: any) =>
        Object.values(participantRows).filter((row: any) => matchesMongoWhere(row as MongoDocument, args?.where ?? {})),
      ),
    },
    messageStatusEntry: {
      findMany: jest.fn<any>(async () => []),
      findFirst: jest.fn<any>(async () => null),
    },
    conversationShareLink: {
      findUnique: jest.fn<any>().mockResolvedValue(null),
      findMany: jest.fn<any>(async () => []),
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
    return data.map((row: any) => row.messageId).sort();
  } finally {
    await app.close();
  }
}

describe('GET /mentions/me — la DEMANDE en attente ne s’annonce pas davantage ici qu’ailleurs (#20971)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('sert la mention du lecteur dont rien ne le borne — la garde retire un lecteur, pas le canal', async () => {
    expect(await servedMentions([mention(MSG(1), CONV_VIVANT, MAINTENANT)])).toEqual([MSG(1)]);
  });

  it('ne sert PAS la mention d’une conversation encore dans la BOÎTE DE DEMANDES', async () => {
    expect(
      await servedMentions([
        mention(MSG(1), CONV_VIVANT, MAINTENANT),
        mention(MSG(4), CONV_DEMANDE, MAINTENANT),
      ]),
    ).toEqual([MSG(1)]);
  });

  it('sert de nouveau la mention dès que la demande a reçu une RÉPONSE — répondre vaut accord (#16053)', async () => {
    expect(
      await servedMentions([mention(MSG(5), CONV_DEMANDE_REPONDUE, MAINTENANT)]),
    ).toEqual([MSG(5)]);
  });

  it('un participant SANS la colonne de demande reste servi — l’absence n’est pas une demande', async () => {
    expect(await servedMentions([mention(MSG(1), CONV_VIVANT, MAINTENANT)])).toEqual([MSG(1)]);
  });

  it('la garde de BANNISSEMENT survit à la composition — l’actif-et-banni reste écarté', async () => {
    expect(
      await servedMentions([
        mention(MSG(1), CONV_VIVANT, MAINTENANT),
        mention(MSG(3), CONV_BANNI, MAINTENANT),
      ]),
    ).toEqual([MSG(1)]);
  });
});
