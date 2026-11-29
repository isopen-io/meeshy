/**
 * #20906 — **la projection d'une porte, mesurée AU SITE** (audit adversarial,
 * C1 et C3).
 *
 * `withoutClosedShareLinks` lit le lien d'un invité par `guestShareLinkId` : la
 * colonne de la participation, et `anonymousSession.shareLinkId` en REPLI. La
 * forme « id du lien sur la seule session » vit en production —
 * `historyFloor.ts` la documente (lignes migrées par
 * `migrate-to-participant-model.ts`, qui n'écrit QUE la copie) et
 * `ExpiredShareLinksCleanupService` la pagine explicitement.
 *
 * Le lot avait élargi trois `select` à la main SANS `anonymousSession`. Le repli
 * ne se déclenchait donc jamais : la ligne était « sans lien », donc admise, les
 * quatre morts comprises. **Trois choses ont manqué ensemble** :
 *
 * 1. `tsc` — muet, parce que la projection n'était liée à aucun type ;
 * 2. le double partagé `liveParticipantTable` — **AVEUGLE au `select`**, donc
 *    incapable par construction de voir une projection manquante ;
 * 3. les témoins — aucun : retirer `joinedAt` de deux des trois projections n'en
 *    faisait tomber aucun.
 *
 * Ces témoins montent le double en `projectRows: true`, c'est-à-dire en
 * APPLIQUANT le `select` de la production. Rétrécir la projection d'un de ces
 * sites les fait tomber.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';

import { loadAdmittedAudience } from '../conversationAudienceRooms';
import { readerSignedTargets } from '../readerSignedDelivery';
import { liveParticipantTable } from '../../__tests__/helpers/live-audience-double';
import { type MongoDocument } from '../../__tests__/helpers/mongo-where';
import { LINKED_READER_SELECT } from '../../services/attachments/fileReaderAdmission';

const CONV = '507f1f77bcf86cd799439011';
const LINK_FERME = 'lnk-ferme';
const NOW = new Date('2026-11-29T12:00:00.000Z');
const ENTRE = new Date('2026-11-01T00:00:00.000Z');

/**
 * L'hôte, et un invité ANONYME dont l'id de lien ne vit QUE sur sa session.
 * Son lien est FERMÉ (`isActive: false`), pas échu : c'est la mort que la porte
 * ne lisait pas.
 */
const rows = (): MongoDocument[] => [
  {
    id: 'p-hote',
    userId: 'u-hote',
    conversationId: CONV,
    isActive: true,
    type: 'user',
    shareLinkId: null,
    joinedAt: ENTRE,
    anonymousSession: null,
  },
  {
    id: 'p-session',
    userId: null,
    conversationId: CONV,
    isActive: true,
    type: 'anonymous',
    shareLinkId: null,
    joinedAt: ENTRE,
    anonymousSession: { shareLinkId: LINK_FERME, rights: null },
  },
];

const liens = () =>
  jest.fn(async () => [{ id: LINK_FERME, expiresAt: null, isActive: false, guestRevocationPendingAt: null }]);

const prismaOf = () => ({
  participant: liveParticipantTable(rows(), { projectRows: true }),
  conversationShareLink: { findMany: liens() },
});

/**
 * `readerSignedTargets` lit ses participants **SANS `take`** — une lecture NUE
 * au sens de #4165, que le double partagé refuse à juste titre. C'est un
 * constat à part, hors du périmètre de ce lot : #20918. Son double est donc
 * local, et il APPLIQUE le `select` comme l'autre, ce qui est tout ce que ces
 * témoins-ci exigent.
 */
const prismaSansBorne = () => ({
  participant: {
    findMany: jest.fn(async (args: { select?: Record<string, unknown> }) =>
      rows().map((row) =>
        Object.fromEntries(Object.keys(args.select ?? row).filter((k) => k in row).map((k) => [k, (row as never)[k as never]])),
      ),
    ),
  },
  conversationShareLink: { findMany: liens() },
});

describe('#20906 — un lien FERMÉ porté par la seule session ferme aussi les AUDIENCES', () => {
  it('`loadAdmittedAudience` exclut l\'invité, et le nomme dans son complément', async () => {
    const audience = await loadAdmittedAudience(prismaOf() as never, CONV, { now: NOW, onError: jest.fn() });

    expect(audience.targets.map((t) => t.id)).toEqual(['p-hote']);
    // Le complément est ce qui ferme la room de conversation (`except`) ET la
    // file hors ligne : une liste rétrécie ne suffit pas (#20855).
    expect([...audience.excludedKeys]).toEqual(['p-session']);
  });

  it('`readerSignedTargets` ne lui signe AUCUNE adresse', async () => {
    const targets = await readerSignedTargets(prismaSansBorne() as never, {
      conversationId: CONV,
      isViewOnce: true,
      attachments: [{ id: 'a-1', fileUrl: '/u/a-1.jpg', mimeType: 'image/jpeg' }],
      now: NOW,
    } as never);

    expect((targets ?? []).map((t) => t.participantId)).toEqual(['p-hote']);
  });

  /**
   * La preuve que le double MORD : sans `anonymousSession` dans le `select`, le
   * repli ne voit rien et l'invité repasse. Ce témoin est la MUTATION rendue
   * explicite — il documente ce que les deux précédents mesurent.
   */
  it('la projection du lecteur est bien celle que la porte exige', async () => {
    const prisma = prismaOf();

    await loadAdmittedAudience(prisma as never, CONV, { now: NOW, onError: jest.fn() });

    const select = prisma.participant.lastArgs()?.select ?? {};
    for (const colonne of Object.keys(LINKED_READER_SELECT)) {
      expect(select).toHaveProperty(colonne);
    }
  });
});
