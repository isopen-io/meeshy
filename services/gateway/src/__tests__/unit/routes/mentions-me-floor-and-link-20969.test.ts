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
import { matchesMongoWhere, type MongoDocument } from '../../helpers/mongo-where';
import { PARTICIPATION_VIVANTE } from '../../../routes/conversations/utils/access-control';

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
const CONV_DEMANDE = '507f1f77bcf86cd799430014';

const PART_VIVANT = '507f1f77bcf86cd799430020';
const PART_LIEN_ECHU = '507f1f77bcf86cd799430021';
const PART_SOUS_PLANCHER = '507f1f77bcf86cd799430022';
const PART_BANNI = '507f1f77bcf86cd799430023';
const PART_DEMANDE = '507f1f77bcf86cd799430024';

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
      isActive: true, bannedAt: null, messageRequestAt: null,
    },
    // Entré par un lien désormais ÉCHU.
    [CONV_LIEN_ECHU]: {
      id: PART_LIEN_ECHU, conversationId: CONV_LIEN_ECHU, userId: USER_ID, role: 'member',
      joinedAt: JADIS, historyVisibleFrom: null, shareLinkId: LIEN_ECHU,
      permissions: null, anonymousSession: null, user: { role: 'USER' },
      isActive: true, bannedAt: null, messageRequestAt: null,
    },
    // Arrivé APRÈS le message qui le nomme.
    [CONV_SOUS_PLANCHER]: {
      id: PART_SOUS_PLANCHER, conversationId: CONV_SOUS_PLANCHER, userId: USER_ID, role: 'member',
      joinedAt: ARRIVEE, historyVisibleFrom: ARRIVEE, shareLinkId: LIEN_VIVANT,
      permissions: null, anonymousSession: null, user: { role: 'USER' },
      isActive: true, bannedAt: null, messageRequestAt: null,
    },
    // ACTIF-ET-BANNI : la ligne EXISTE en base (#10436 a fermé le producteur,
    // la migration `2026-11-07-participant-active-and-banned` n'a été exécutée
    // nulle part). C'est la clause, et elle seule, qui l'écarte — d'où un
    // double qui l'ÉVALUE.
    [CONV_BANNI]: {
      id: PART_BANNI, conversationId: CONV_BANNI, userId: USER_ID, role: 'member',
      joinedAt: JADIS, historyVisibleFrom: null, shareLinkId: null,
      permissions: null, anonymousSession: null, user: { role: 'USER' },
      isActive: true, bannedAt: JADIS, messageRequestAt: null,
    },
    // DEMANDE DE MESSAGE EN ATTENTE (#20971) : la ligne est VIVANTE — ni
    // inactive, ni bannie — et le lien est sain. Rien de ce que #20969 a posé
    // ne l'écarte ; seule la marque `messageRequestAt` le fait.
    [CONV_DEMANDE]: {
      id: PART_DEMANDE, conversationId: CONV_DEMANDE, userId: USER_ID, role: 'member',
      joinedAt: JADIS, historyVisibleFrom: null, shareLinkId: null,
      permissions: null, anonymousSession: null, user: { role: 'USER' },
      isActive: true, bannedAt: null, messageRequestAt: JADIS,
    },
  };

  const prisma = {
    message: { findFirst: jest.fn<any>().mockResolvedValue(null), findMany: jest.fn<any>().mockResolvedValue([]) },
    participant: {
      findFirst: jest.fn<any>(async (args: any) => participantRows[args?.where?.conversationId] ?? null),
      findMany: jest.fn<any>(async (args: any) => {
        probe.readerReads.push(args);
        // **Le double ÉVALUE la clause reçue**, il ne la contourne pas : sans
        // cela, le témoin du banni passerait pour une raison ÉTRANGÈRE — la
        // fixture fabriquerait l'absence de ligne au lieu de laisser la clause
        // l'écarter, et la mutation « `isActive` nu » resterait VERTE. Mesuré
        // par l'audit adversarial du lot : 4 suites / 56 témoins verts sous
        // cette mutation. C'est la forme « une garde ANNONCÉE par un
        // doc-comment n'est pas une garde ».
        return Object.values(participantRows).filter((row: any) =>
          matchesMongoWhere(row as MongoDocument, args?.where ?? {}),
        );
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

  /**
   * ⚠️ **Ce témoin exerce le rang `historyVisibleFrom`, jamais le rang du
   * LIEN.** La fixture porte une date d'octroi, donc la descente de
   * `historyFloor` tranche avant d'avoir à lire le lien, et les deux liens du
   * double accordent l'historique. Le chemin le plus FRÉQUENT en production —
   * un lecteur entré par un lien qui REFUSE l'historique
   * (`allowViewHistory: false` ⇒ plancher = `joinedAt`) — n'est donc pas
   * exercé ici ; il a ses propres témoins chez `historyFloor`, mais le CÂBLAGE
   * de cette branche-là n'est prouvé par rien de ce fichier.
   *
   * Relevé par l'audit adversarial du lot (C5), et écrit plutôt que corrigé en
   * silence : **un témoin dont la limite n'est pas écrite se lit comme une
   * garde complète.**
   */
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
   * LE BANNISSEMENT, et c'est la CLAUSE qui l'écarte — pas la fixture.
   *
   * La ligne de `CONV_BANNI` EXISTE dans le double (`isActive: true,
   * bannedAt ≠ null`, la population que #10436 a cessé de produire et que la
   * migration n'a reprise nulle part) et le double **évalue** le `where` reçu.
   * Si la clause revenait à `isActive` nu, la ligne passerait, sa conversation
   * aurait un plancher nul, et la mention serait SERVIE.
   *
   * La première version de ce témoin fabriquait l'absence de ligne et son
   * double ignorait le `where` : il prouvait la POLARITÉ du fail-closed, pas
   * que la clause écarte un banni — et son doc-comment AFFIRMAIT le mécanisme.
   * Mesuré par l'audit adversarial : sous la mutation « `isActive` nu », 4
   * suites et 56 témoins restaient VERTS.
   *
   * > **Une garde ANNONCÉE par un doc-comment n'est pas une garde**, et un
   * > double qui contourne la clause qu'il prétend exercer la rend
   * > indémontrable.
   */
  it('n’admet PAS un membre actif-et-BANNI — la clause l’écarte, et le double l’évalue', async () => {
    const { ids } = await servedMentions([
      mention(MSG(1), CONV_VIVANT, MAINTENANT),
      mention(MSG(4), CONV_BANNI, MAINTENANT),
    ]);

    expect(ids).toEqual([MSG(1)]);
  });

  /**
   * Et la clause se lit aussi sur la REQUÊTE, depuis la constante IMPORTÉE :
   * une recopie dériverait d'elle en silence. Les deux témoins ne se subsument
   * pas — celui-ci tombe même si le double cessait d'évaluer.
   */
  it('épelle la LOI dans le `where` de sa lecture de lecteur, jamais `isActive` nu', async () => {
    const { probe } = await servedMentions([mention(MSG(1), CONV_VIVANT, MAINTENANT)]);

    expect(probe.readerReads[0]?.where).toMatchObject(PARTICIPATION_VIVANTE);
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
    // **LE REPLI DE SESSION, et il est obtenu par RECOUVREMENT.** Ce site
    // projette `HISTORY_FLOOR_PARTICIPANT_SELECT`, qui porte
    // `anonymousSession: { select: { rights, shareLinkId } }` — donc les
    // colonnes que `withoutDeadShareLinks` EXIGE y sont, mais sans que le site
    // spread `LINKED_READER_SELECT`. Mesuré par l'audit : une recopie à la main
    // sans `anonymousSession` laisse les sept témoins VERTS et ne rend qu'un
    // `TS6133` d'import inutilisé — on retombe alors dans #20906-C1, « sans
    // lien » (admis, les quatre morts comprises) ET « sans plancher » (tout
    // l'historique), les deux lois perdues d'un coup.
    //
    // Et le double spread naïf est une RÉGRESSION, vérifiée :
    // `{ ...HISTORY_FLOOR_PARTICIPANT_SELECT, ...LINKED_READER_SELECT }`
    // écrase `anonymousSession` et SUPPRIME `rights`, donc le rang du plancher
    // qui lit `anonymousSession.rights.canViewHistory`. C'est donc ce témoin
    // qui garde le recouvrement, pas un spread de plus.
    expect((select.anonymousSession as { select?: Record<string, unknown> } | undefined)?.select?.shareLinkId).toBe(true);
    expect((select.anonymousSession as { select?: Record<string, unknown> } | undefined)?.select?.rights).toBe(true);
  });

  it('une liste VIDE n’ouvre aucune lecture de lecteur', async () => {
    const { probe } = await servedMentions([]);

    expect(probe.readerReads).toEqual([]);
  });
});

/**
 * ## La QUATRIÈME population de #20971 : la DEMANDE de message en attente
 *
 * #20969 a fermé trois des quatre populations que l'inbox admettait de trop —
 * le banni-mais-actif, l'inscrit au lien échu, celui que le plancher exclut.
 * La quatrième restait : **le porteur d'une demande de message en attente**,
 * que `withoutPendingMessageRequests` retient sur le socket depuis #14107 et
 * que l'unité partagée retient sur les six émetteurs depuis #20970.
 *
 * Même asymétrie que celle que #20969 a corrigée : **la surface qui sert le
 * TEXTE avait une garde de moins que celle qui sert l'événement.** Un inconnu
 * dont la demande n'est pas acceptée ne fait plus sonner le téléphone de sa
 * cible, ne reçoit plus `mention:created` — et lisait le texte intégral du
 * message en appelant `GET /mentions/me`.
 *
 * ### Pourquoi la marque se lit sur la ligne DÉJÀ LUE, et pas par une seconde lecture
 *
 * `mentionRecipients.ts` lit les demandes **sans aucune clause d'activité**,
 * parce que `messageRequestAt` survit sur des lignes que l'audience vivante ne
 * voit plus (`delete-for-me.ts`, `leave.ts`, `participant-ban-core.ts` écrivent
 * `isActive: false` sans l'effacer). Transposer tel quel ici demanderait une
 * seconde lecture — et c'est INUTILE, pour une raison de SCHÉMA, pas de
 * commodité :
 *
 * > `@@unique([conversationId, userId, sessionTokenHash])` — un INSCRIT est
 * > `(C, userId, null)`, donc il a **au plus UNE** ligne par conversation
 * > (la troisième colonne n'existe que pour distinguer les anonymes entre eux).
 *
 * Cette route est authentifiée en inscrit. Si l'unique ligne du lecteur est
 * inactive, la lecture sous `PARTICIPATION_VIVANTE` ne rend rien et le
 * fail-closed de #20969 écarte déjà la conversation. Il n'y a donc aucune
 * population qu'une seconde lecture attraperait — la colonne sur la lecture
 * existante est EXACTE ici, et ne l'est pas chez `mentionRecipients`, qui juge
 * des CANDIDATS dont on ne sait rien.
 *
 * Le prédicat est `pendingRequestUserIds` (`services/messaging/pendingMessageRequests.ts`),
 * le jumeau PUR qui existe précisément pour les sites qui ont déjà la colonne —
 * jamais une quatrième copie de la règle.
 */
describe('GET /mentions/me — la DEMANDE de message en attente (#20971)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('ne sert PAS la mention d’une conversation où le lecteur porte une DEMANDE en attente', async () => {
    const { ids } = await servedMentions([
      mention(MSG(1), CONV_VIVANT, MAINTENANT),
      mention(MSG(4), CONV_DEMANDE, MAINTENANT),
    ]);

    expect(ids).toEqual([MSG(1)]);
  });

  it('ne sert RIEN quand la seule mention vient d’une conversation en demande', async () => {
    const { ids } = await servedMentions([mention(MSG(4), CONV_DEMANDE, MAINTENANT)]);

    expect(ids).toEqual([]);
  });

  /**
   * **Le témoin de PROJECTION, et il ne se subsume pas avec ceux de valeur.**
   * Un double Prisma rend les colonnes de ses lignes quel que soit le `select`
   * — donc les deux témoins ci-dessus resteraient VERTS si la route cessait de
   * projeter `messageRequestAt`, pendant qu'en production la colonne vaudrait
   * `undefined` et que `pendingRequestUserIds`, qui exige une DATE, ne
   * retiendrait plus personne. La garde serait inerte sans qu'aucun témoin ne
   * rougisse (#20906).
   */
  it('DEMANDE la colonne de la marque dans sa projection', async () => {
    const { probe } = await servedMentions([mention(MSG(1), CONV_VIVANT, MAINTENANT)]);

    expect(probe.readerReads[0]?.select).toMatchObject({ messageRequestAt: true });
  });
});
