/**
 * #20906 — **le REPLI de session, projeté là où les audiences le lisent.**
 *
 * #20909 a livré la loi des quatre morts d'un lien et l'a rendue consciente de
 * sa POPULATION (`userId` requis : un inscrit entré par lien garde son accès,
 * un porteur sans compte le perd). Son contrat déclare `anonymousSession`
 * OPTIONNEL, avec sa dégradation écrite : « absent, seule la colonne décide —
 * exactement comme avant ce lot ».
 *
 * La phrase est juste. Ce qu'elle ne dit pas, c'est **chez qui** la colonne
 * manque : les TROIS lectures d'audience étaient précisément dans ce cas. Un
 * champ non projeté vaut `undefined`, donc `guestShareLinkId` ne voyait rien,
 * donc une ligne dont l'id de lien ne vit que sur la SESSION était « sans
 * lien » — admise, les quatre morts comprises. La forme vit en production
 * (`historyFloor.ts` la documente, `ExpiredShareLinksCleanupService` la pagine).
 *
 * > **Une dégradation documentée n'est pas une dégradation choisie.**
 *
 * Ces témoins montent le double PARTAGÉ, qui APPLIQUE le `select` — **relations
 * imbriquées comprises** — et le fait par DÉFAUT depuis #20917. C'est ce qui les
 * distingue du double local d'`admittedAudienceProjectionApplied.test.ts`, qui
 * filtre les clés PLATES (`select?.[key] === true`) et ne peut donc, par
 * construction, ni exprimer ni attraper une relation manquante.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';

import { loadAdmittedAudience } from '../conversationAudienceRooms';
import { liveParticipantTable } from '../../__tests__/helpers/live-audience-double';
import { type MongoDocument } from '../../__tests__/helpers/mongo-where';
import { LINKED_READER_SELECT } from '../../services/attachments/fileReaderAdmission';

const CONV = '507f1f77bcf86cd799439011';
const LINK_FERME = '507f1f77bcf86cd799439020';
const NOW = new Date('2026-11-29T12:00:00.000Z');
const ENTRE = new Date('2026-11-01T00:00:00.000Z');

/**
 * L'hôte, et un porteur SANS COMPTE dont l'id de lien ne vit QUE sur sa
 * session. Son lien est FERMÉ (`isActive: false`), pas échu : c'est la mort que
 * la projection empêchait de voir, et la population que la loi retire.
 */
const rows = (): MongoDocument[] => [
  {
    id: 'p-hote',
    userId: 'u-hote',
    conversationId: CONV,
    isActive: true,
    shareLinkId: null,
    joinedAt: ENTRE,
    anonymousSession: null,
  },
  {
    id: 'p-session',
    userId: null,
    conversationId: CONV,
    isActive: true,
    shareLinkId: null,
    joinedAt: ENTRE,
    anonymousSession: { shareLinkId: LINK_FERME },
  },
];

const prismaOf = () => ({
  // Pas de `projectRows: true` : le double APPLIQUE le `select` par DÉFAUT
  // depuis #20917. Le drapeau explicite était la seule façon de l'obtenir quand
  // ce témoin a été écrit.
  participant: liveParticipantTable(rows()),
  conversationShareLink: {
    // Le double DÉCLARE son argument : sans lui, `toHaveBeenCalledWith` est un
    // `TS2554` (« Expected 0 arguments, but got 1 ») que le cliquet
    // `tsc-never-loaded-tests-ratchet` compte — il n'est pas dans les quatre
    // codes que `ts-jest` musèle, donc la suite passe au vert et le cliquet
    // rougit, à deux jobs de distance.
    findMany: jest.fn(async (_args: { readonly where?: unknown; readonly select?: unknown }) => [
      { id: LINK_FERME, expiresAt: null, isActive: false, guestRevocationPendingAt: null },
    ]),
  },
});

describe('#20906 — un lien FERMÉ porté par la SEULE session ferme aussi les audiences', () => {
  it('`loadAdmittedAudience` écarte le porteur sans compte, et le NOMME dans son complément', async () => {
    const prisma = prismaOf();

    const audience = await loadAdmittedAudience(prisma as never, CONV, { now: NOW, onError: jest.fn() });

    expect(audience.targets.map((t) => t.id)).toEqual(['p-hote']);
    // Le complément est ce qui ferme la room de conversation (`except`) ET la
    // file hors ligne : rétrécir la liste des rooms ne suffit pas (#20855).
    expect([...audience.excludedKeys]).toEqual(['p-session']);
  });

  it('la lecture DEMANDE le lien de la session — sans quoi elle ne demande rien du tout', async () => {
    const prisma = prismaOf();

    await loadAdmittedAudience(prisma as never, CONV, { now: NOW, onError: jest.fn() });

    expect(prisma.conversationShareLink.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: { in: [LINK_FERME] } } }),
    );
  });

  /**
   * La projection, asserted sur la REQUÊTE — un sur-ensemble, jamais une
   * égalité : épingler l'ensemble exact ferait rougir le prochain élargissement
   * légitime.
   */
  it('la projection de l\'audience porte ce que la porte exige, relation comprise', async () => {
    const prisma = prismaOf();

    await loadAdmittedAudience(prisma as never, CONV, { now: NOW, onError: jest.fn() });

    const select = prisma.participant.lastArgs()?.select ?? {};
    for (const colonne of Object.keys(LINKED_READER_SELECT)) {
      expect(select).toHaveProperty(colonne);
    }
    expect(select).toHaveProperty('userId', true);
  });
});
