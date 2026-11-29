/**
 * #9600 / #9646 — UN prédicat dit qui peut lire un fichier protégé, et il sert
 * les deux côtés : la route qui le SERT (adresse signée, par identifiant) et la
 * remise temps réel qui DISTRIBUE ses adresses signées. Membre actif, jamais
 * banni (la colonne absente vaut « jamais banni »), et dont le lien de partage
 * d'entrée ADMET ENCORE.
 *
 * #20896 a élargi la troisième condition de l'échéance aux QUATRE morts d'un
 * lien — pour les porteurs SANS COMPTE seulement. Les quatre morts, la
 * population et le coût sont gardés par `fileReaderAdmission.deadLinks.test.ts` ;
 * ce fichier garde la forme de la loi d'appartenance et les deux propriétés qui
 * ne dépendent d'aucune population (coût nul sans lien, fail-closed de
 * lecture).
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';

import { ADMITTED_FILE_READER_WHERE, withoutExpiredShareLinks } from '../fileReaderAdmission';

const NOW = new Date('2026-10-08T10:00:00.000Z');

describe('ADMITTED_FILE_READER_WHERE', () => {
  it('exige un participant actif, et la colonne de bannissement absente ou nulle', () => {
    expect(ADMITTED_FILE_READER_WHERE).toEqual({
      isActive: true,
      OR: [{ bannedAt: null }, { bannedAt: { isSet: false } }],
    });
  });
});

describe('withoutExpiredShareLinks', () => {
  // Le double rend les QUATRE colonnes de la loi, dans l'état VIVANT par défaut :
  // un double qui n'en rend que deux ferait répondre `undefined` à la loi, donc
  // « rien de décidé », et masquerait une mort que la production verrait.
  const linkPrisma = (links: Array<{ id: string; expiresAt?: Date | null }>) => ({
    conversationShareLink: {
      findMany: jest.fn(async () =>
        links.map((link) => ({ expiresAt: null, isActive: true, guestRevocationPendingAt: null, ...link })),
      ),
    },
  });

  it('ne lit aucun lien quand personne n’est entré par lien', async () => {
    const prisma = linkPrisma([]);
    const row = { id: 'p1', userId: null, shareLinkId: null };
    const kept = await withoutExpiredShareLinks(prisma as never, [row], NOW);
    expect(kept).toEqual([row]);
    expect(prisma.conversationShareLink.findMany).not.toHaveBeenCalled();
  });

  // Les lignes NOMMENT leur population depuis #20896 : `userId` prouve un compte,
  // et la loi ne retire pas la même chose aux deux. Une ligne qui ne le prouve
  // pas est un porteur SANS COMPTE — c'est l'état réel en base, Prisma n'écrivant
  // pas la colonne qu'aucun créateur ne lui donne.
  it('écarte un invité dont le lien est échu, garde celui dont le lien vit', async () => {
    const prisma = linkPrisma([
      { id: 'l-old', expiresAt: new Date(NOW.getTime() - 1) },
      { id: 'l-live', expiresAt: new Date(NOW.getTime() + 60_000) },
    ]);
    const kept = await withoutExpiredShareLinks(
      prisma as never,
      [
        { id: 'p-old', userId: null, shareLinkId: 'l-old' },
        { id: 'p-live', userId: null, shareLinkId: 'l-live' },
        { id: 'p-member', userId: 'u-member', shareLinkId: null },
      ],
      NOW,
    );
    expect(kept.map((p) => p.id)).toEqual(['p-live', 'p-member']);
  });

  it('n’admet plus l’invité SANS COMPTE dont la ligne de lien a DISPARU (#20896)', async () => {
    // Elle le GARDAIT, et c'était la divergence : `loadGuestShareLinkGate` la
    // déclare `missing` et la garde commune la refuse depuis #10492.
    const prisma = linkPrisma([]);
    const kept = await withoutExpiredShareLinks(
      prisma as never,
      [{ id: 'p-gone', userId: null, shareLinkId: 'l-gone' }],
      NOW,
    );
    expect(kept).toEqual([]);
  });

  it('ferme tous les invités par lien quand la lecture des liens échoue', async () => {
    const prisma = { conversationShareLink: { findMany: jest.fn(async () => { throw new Error('down'); }) } };
    const kept = await withoutExpiredShareLinks(
      prisma as never,
      [{ id: 'p-guest', userId: null, shareLinkId: 'l1' }, { id: 'p-member', userId: 'u-m', shareLinkId: null }],
      NOW,
    );
    expect(kept.map((p) => p.id)).toEqual(['p-member']);
  });
});
