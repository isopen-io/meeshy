/**
 * ## `GET /mentions/messages/:messageId` — le BANNISSEMENT et le LIEN (#21029)
 *
 * La sœur de `GET /mentions/me` dans le même fichier contrôlait l'accès par
 * `conversation: { participants: { some: { userId, isActive: true } } }` —
 * **`isActive` NU**, la forme exacte que #20969 venait de retirer dix-huit
 * lignes plus bas, et que `fileReaderAdmission` nomme explicitement comme
 * n'étant PAS la loi d'appartenance.
 *
 * Elle ne sert pas le TEXTE du message, et c'est pour cela qu'elle avait été
 * rangée du bon côté : le doc-comment du témoin de #20969 affirme deux fois que
 * « sa sœur du même fichier est gardée, elle ». Elle l'était sur le PLANCHER et
 * sur `captureNoticeWithheldFrom`, et sur rien d'autre — **une phrase vraie de
 * ce qu'elle énumère et fausse de ce qu'elle laisse lire.**
 *
 * Ce qu'elle rendait à un banni-mais-actif, ou à un inscrit entré par un lien
 * ÉCHU : l'**EXISTENCE** du message, et l'**IDENTITÉ** — `id`, `username`,
 * `displayName`, `avatar` — de chaque personne qu'il nomme. Soit la liste
 * nominative de participants d'une conversation dont toutes les autres portes
 * l'ont exclu : `conversation:<id>`, le REST, les trois éventails de
 * notification, et les six émetteurs de `mention:created` depuis #20970.
 *
 * ### Pourquoi ce lot n'a PAS la question de produit du lot voisin
 *
 * Il juge le **BANNISSEMENT** et la **MORT D'UN LIEN**, deux interdits de
 * LECTURE établis et appliqués partout ailleurs. Il ne juge pas
 * `messageRequestAt`, dont l'audit du 2026-11-29 a mesuré qu'il n'interdit que
 * la SOLLICITATION (#21030, `décision-produit`) — la confusion qui a coûté le
 * retrait d'un lot le même jour.
 *
 * ### 404, jamais 403
 *
 * Même réponse que le plancher juste en dessous, et pour la même raison écrite
 * sur place : un 403 confirmerait exactement ce qu'on cache.
 *
 * @jest-environment node
 */
import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import Fastify, { type FastifyInstance } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';

import { matchesMongoWhere, type MongoDocument } from '../../helpers/mongo-where';
import { PARTICIPATION_VIVANTE } from '../../../routes/conversations/utils/access-control';

const mockGetMentionsForMessage = jest.fn<any>();
jest.mock('../../../services/MentionService', () => ({
  MentionService: jest.fn().mockImplementation(() => ({
    getRecentMentionsForUser: jest.fn<any>().mockResolvedValue([]),
    getMentionsForMessage: (...args: any[]) => mockGetMentionsForMessage(...args),
  })),
}));

const USER_ID = '507f1f77bcf86cd799430001';
const CONV = '507f1f77bcf86cd799430010';
const MSG = '507f1f77bcf86cd799430030';
const PART = '507f1f77bcf86cd799430020';
const NOMME = '507f1f77bcf86cd799430077';

const LIEN_ECHU = 'lnk-echu';
const LIEN_VIVANT = 'lnk-vivant';
const JADIS = new Date('2026-11-01T00:00:00.000Z');
const MAINTENANT = new Date('2026-11-29T12:00:00.000Z');
const PLUS_TARD = new Date('2099-01-01T00:00:00.000Z');

jest.mock('../../../middleware/auth', () => ({
  createUnifiedAuthMiddleware: () => async (req: any) => {
    req.authContext = { type: 'registered', userId: USER_ID, hasFullAccess: true };
  },
  isRegisteredUser: () => true,
}));

type Ligne = {
  readonly isActive?: boolean;
  readonly bannedAt?: Date | null | undefined;
  readonly shareLinkId?: string | null;
  /** La colonne est ABSENTE du document, ce que `null` ne modélise pas. */
  readonly sansColonneBannedAt?: boolean;
};

type Sonde = { readonly messageReads: any[]; readonly readerReads: any[] };

/**
 * Le double **ÉVALUE** le `where` reçu sur la ligne de participation imbriquée.
 * Sans cela le témoin du banni passerait pour une raison ÉTRANGÈRE — la fixture
 * fabriquerait l'absence au lieu de laisser la clause l'écarter — et la
 * mutation « `isActive` nu » resterait VERTE. C'est la mesure que l'audit
 * adversarial de #20969 a faite trois fois.
 */
async function mentionsServies(
  ligne: Ligne,
  /**
   * Les AUTRES participations vivantes du même lecteur, dans d'AUTRES
   * conversations. Elles existent pour que la PORTÉE de la porte soit
   * mesurable : sans elles, une lecture privée de son `conversationId` rend la
   * même chose qu'une lecture bornée, et la garde peut devenir inerte sans
   * qu'un seul témoin rougisse (mesuré : 64 verts).
   */
  ailleurs: readonly { readonly conversationId: string; readonly shareLinkId?: string | null }[] = [],
): Promise<{ statut: number; ids: string[]; sonde: Sonde }> {
  const sonde: Sonde = { messageReads: [], readerReads: [] };
  mockGetMentionsForMessage.mockResolvedValue([
    { id: NOMME, username: 'victime', displayName: 'Victime', avatar: null },
  ]);

  const row = {
    id: PART, conversationId: CONV, userId: USER_ID, role: 'member',
    joinedAt: JADIS, historyVisibleFrom: null, permissions: null,
    anonymousSession: null, user: { role: 'USER' },
    isActive: ligne.isActive ?? true,
    ...(ligne.sansColonneBannedAt ? {} : { bannedAt: ligne.bannedAt ?? null }),
    shareLinkId: ligne.shareLinkId ?? null,
  };

  const autresLignes = ailleurs.map((autre, index) => ({
    ...row,
    id: `${PART}-ailleurs-${index}`,
    conversationId: autre.conversationId,
    shareLinkId: autre.shareLinkId ?? null,
  }));
  const toutesLesLignes = [row, ...autresLignes];

  const prisma = {
    message: {
      findFirst: jest.fn<any>(async (args: any) => {
        sonde.messageReads.push(args);
        // La clause imbriquée est ÉVALUÉE contre la ligne du lecteur.
        const some = args?.where?.conversation?.participants?.some ?? {};
        if (!matchesMongoWhere(row as MongoDocument, some)) return null;
        return { id: MSG, conversationId: CONV, createdAt: MAINTENANT, deletedAt: null };
      }),
      findMany: jest.fn<any>(async () => []),
    },
    participant: {
      findFirst: jest.fn<any>(async (args: any) => {
        sonde.readerReads.push(args);
        return toutesLesLignes.find((l) => matchesMongoWhere(l as MongoDocument, args?.where ?? {})) ?? null;
      }),
      // **Filtre LIGNE À LIGNE, et c'est ce qui rend la portée mesurable.** Un
      // double qui rend `[row]` dès que la clause apparie UNE ligne ne peut pas
      // distinguer une lecture bornée d'une lecture qui ratisse toutes les
      // conversations du lecteur.
      findMany: jest.fn<any>(async (args: any) => {
        sonde.readerReads.push(args);
        return toutesLesLignes.filter((l) => matchesMongoWhere(l as MongoDocument, args?.where ?? {}));
      }),
    },
    messageStatusEntry: { findMany: jest.fn<any>(async () => []), findFirst: jest.fn<any>(async () => null) },
    conversationShareLink: {
      findUnique: jest.fn<any>(async (args: any) =>
        args?.where?.id === LIEN_ECHU
          ? { id: LIEN_ECHU, isActive: true, expiresAt: JADIS, guestRevocationPendingAt: null, allowViewHistory: true }
          : { id: LIEN_VIVANT, isActive: true, expiresAt: PLUS_TARD, guestRevocationPendingAt: null, allowViewHistory: true }),
      findMany: jest.fn<any>(async (args: any) => {
        const voulus: string[] = args?.where?.id?.in ?? [];
        return [
          { id: LIEN_ECHU, isActive: true, expiresAt: JADIS, guestRevocationPendingAt: null, allowViewHistory: true },
          { id: LIEN_VIVANT, isActive: true, expiresAt: PLUS_TARD, guestRevocationPendingAt: null, allowViewHistory: true },
        ].filter((lien) => voulus.includes(lien.id));
      }),
    },
  } as unknown as PrismaClient;

  const app: FastifyInstance = Fastify({ logger: false });
  app.decorate('prisma', prisma);
  const { default: mentionRoutes } = await import('../../../routes/mentions');
  await app.register(mentionRoutes);
  await app.ready();
  try {
    const res = await app.inject({ method: 'GET', url: `/mentions/messages/${MSG}`, headers: { authorization: 'Bearer t' } });
    const corps = JSON.parse(res.body);
    return { statut: res.statusCode, ids: (corps?.data ?? []).map((r: any) => r.mentionedUserId), sonde };
  } finally {
    await app.close();
  }
}

describe('GET /mentions/messages/:messageId — le bannissement et le lien (#21029)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('sert les nommés au membre que rien ne borne — la garde retire un lecteur, pas le canal', async () => {
    const { statut, ids } = await mentionsServies({});

    expect(statut).toBe(200);
    expect(ids).toEqual([NOMME]);
  });

  /**
   * **Le banni est écarté DEUX fois, et il faut le dire** : par la clause
   * imbriquée de la lecture de message, et par la lecture de lecteur de la
   * porte des liens, qui épelle la même loi. Conséquence mesurée : remettre
   * `isActive` nu dans la clause imbriquée **ne fait PAS tomber ce témoin** —
   * la seconde garde tient. Seule la mutation des DEUX (l'arbre d'avant le
   * lot) le fait rougir, et c'est ce qui a été joué.
   *
   * Ce n'est pas un témoin inerte, c'est de la défense en profondeur ; mais un
   * lecteur qui croirait ce témoin attaché à la seule clause imbriquée se
   * tromperait sur ce qui le tient. Le témoin de REQUÊTE plus bas est celui qui
   * garde cette clause-là, seul.
   */
  it('ne rend RIEN à un membre actif-et-BANNI — et 404, jamais 403', async () => {
    const { statut, ids } = await mentionsServies({ bannedAt: JADIS });

    expect(statut).toBe(404);
    expect(ids).toEqual([]);
  });

  it('ne rend RIEN à un inscrit entré par un lien ÉCHU', async () => {
    const { statut, ids } = await mentionsServies({ shareLinkId: LIEN_ECHU });

    expect(statut).toBe(404);
    expect(ids).toEqual([]);
  });

  it('sert encore celui dont le lien d’entrée est VIVANT', async () => {
    const { statut, ids } = await mentionsServies({ shareLinkId: LIEN_VIVANT });

    expect(statut).toBe(200);
    expect(ids).toEqual([NOMME]);
  });

  /**
   * ## LA PORTÉE, et c'est la garde que rien ne tenait
   *
   * Relevé par l'audit adversarial de #21029. Retirer
   * `conversationId: message.conversationId` du `where` de la porte laissait
   * **64 témoins VERTS** sur les cinq suites `mentions-*`, et rendait la porte
   * inerte pour **tout le monde** :
   *
   * la lecture rend alors TOUTE participation vivante du lecteur ;
   * `withoutDeadShareLinks` admet dès qu'UNE ligne admet — le lien ouvre un
   * DROIT, polarité écrite dans `mentionRecipients.ts` — et une ligne SANS lien
   * est admise **sans aucune requête** (`linkIdOf === null`). Il suffit donc au
   * lecteur d'avoir un seul autre tête-à-tête pour que son lien échu cesse
   * d'être jugé.
   *
   * C'est la classe que le dépôt nomme depuis #20091 : **une portée est une
   * affirmation, et c'est celle que personne ne relit, parce qu'elle ne
   * ressemble pas à un inventaire.** Ni le compilateur (les trois champs sont
   * libres dans `ParticipantWhereInput`), ni les cliquets d'audience
   * (`spellsTheLawForAudit` juge l'épellation de la loi, pas la portée) ne la
   * tiennent.
   */
  it('juge le lien de CETTE conversation, pas celui d’une autre participation du lecteur', async () => {
    const { statut, ids } = await mentionsServies(
      // Sa ligne dans la conversation du message : lien ÉCHU.
      { shareLinkId: LIEN_ECHU },
      // Et ailleurs, un tête-à-tête ordinaire SANS lien — la ligne qui
      // admettait tout le monde quand la portée manquait.
      [{ conversationId: '507f1f77bcf86cd799430099', shareLinkId: null }],
    );

    expect(statut).toBe(404);
    expect(ids).toEqual([]);
  });

  it('borne sa lecture de lecteur à la conversation du message', async () => {
    const { sonde } = await mentionsServies({ shareLinkId: LIEN_VIVANT }, [
      { conversationId: '507f1f77bcf86cd799430099', shareLinkId: null },
    ]);
    const lecturesDeLaLoi = sonde.readerReads.filter(
      (appel) => appel?.where?.isActive === true && Array.isArray(appel?.where?.OR),
    );

    expect(lecturesDeLaLoi[0]?.where).toMatchObject({ conversationId: CONV });
  });

  /**
   * La forme que la PRODUCTION écrit pour un participant JAMAIS banni :
   * `bannedAt` **ABSENT** du document, et non `null`. C'est la raison d'être
   * d'`unsetOrNull` — sous MongoDB, `{ bannedAt: null }` ne retient pas un
   * document dont la clé manque — et la fixture ne l'exerçait pas : seule la
   * première branche de l'`OR` l'était.
   *
   * Le verdict attendu est donc **200** : la colonne absente veut dire « jamais
   * banni », pas « banni ». Ce témoin garde la SECONDE branche de la loi, celle
   * sans laquelle la porte refuserait tous les membres ordinaires.
   */
  it('admet le membre dont la colonne `bannedAt` est ABSENTE — jamais banni, pas banni', async () => {
    const { statut, ids } = await mentionsServies({ sansColonneBannedAt: true });

    expect(statut).toBe(200);
    expect(ids).toEqual([NOMME]);
  });

  /**
   * Le témoin de REQUÊTE, qui ne se subsume pas avec ceux de valeur : un double
   * Prisma rend ses lignes quel que soit le `where`, donc seul celui-ci dit que
   * la LOI a bien atteint la base (#20969).
   */
  it('épelle la LOI dans la clause imbriquée de sa lecture de message, jamais `isActive` nu', async () => {
    const { sonde } = await mentionsServies({});
    const some = sonde.messageReads[0]?.where?.conversation?.participants?.some ?? {};

    expect(some).toMatchObject(PARTICIPATION_VIVANTE);
    expect(some.userId).toBe(USER_ID);
  });

  /**
   * Le témoin de PROJECTION : un champ non projeté vaut `undefined`, donc son
   * prédicat ne se déclenche jamais, donc la garde du lien serait inerte sans
   * qu'aucun témoin de valeur ne rougisse (#20906).
   */
  it('DEMANDE les colonnes du LIEN sur une lecture qui épelle la LOI', async () => {
    const { sonde } = await mentionsServies({ shareLinkId: LIEN_VIVANT });

    // **Le discriminant est la CLAUSE, pas la projection** — et sans lui ce
    // témoin passait AVANT le correctif, pour une raison étrangère :
    // `loadReaderHistoryFloor` lit déjà `HISTORY_FLOOR_PARTICIPANT_SELECT`,
    // qui porte les deux colonnes du lien. Il aurait donc certifié une garde
    // absente en regardant la lecture du PLANCHER, qui juge sous `isActive`
    // NU. Mesuré : vert sur l'arbre d'avant.
    const lecturesDeLaLoi = sonde.readerReads.filter(
      (appel) => appel?.where?.isActive === true && Array.isArray(appel?.where?.OR),
    );
    expect(lecturesDeLaLoi).toHaveLength(1);
    expect(lecturesDeLaLoi[0].where).toMatchObject(PARTICIPATION_VIVANTE);
    expect(lecturesDeLaLoi[0].select).toMatchObject({
      shareLinkId: true,
      anonymousSession: { select: { shareLinkId: true } },
    });
  });
});
