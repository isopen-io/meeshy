/**
 * #20896 — un lien de partage meurt de QUATRE façons, et la porte d'admission
 * n'en lisait qu'UNE.
 *
 * Ce que ce témoin garde est la DIVERGENCE, pas une politique neuve : la
 * fermeture, la suppression et la révocation différée retirent déjà l'accès
 * d'un invité SANS COMPTE par quatre portes (`guestAccessEnd` : REST, connexion
 * socket, minuteur, rafraîchissement de session). La porte des audiences et de
 * la lecture des fichiers, elle, les ADMETTAIT — pendant la fenêtre d'une
 * révocation différée (jusqu'à une heure sur un lien de plus de 200 invités),
 * le REST répondait « accès retiré » pendant que la room servait messages,
 * traductions et adresses SIGNÉES de fichiers.
 *
 * Et il garde l'autre moitié, qui est une DÉCISION : l'INSCRIT entré par lien
 * n'est retiré que par l'ÉCHÉANCE. Le retirer d'un fil dont il est membre à
 * part entière parce que l'hôte a fermé un lien d'invitation est un changement
 * de produit — #20896 (2) —, pas un resserrement de garde.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';

import { withoutExpiredShareLinks, type ShareLinkBoundParticipant } from '../fileReaderAdmission';
import { GUEST_ADMISSION_CLOCK_MARGIN_MS } from '../../shareLinkAdmission';

const NOW = new Date('2026-11-29T10:00:00.000Z');

type LinkRow = {
  id: string;
  expiresAt?: Date | null;
  isActive?: boolean | null;
  guestRevocationPendingAt?: Date | null;
};

const linkPrisma = (links: readonly LinkRow[]) => ({
  conversationShareLink: {
    // Le double DÉCLARE le paramètre que la production lui passe : un
    // `jest.fn(async () => …)` sans paramètre fait rendre `TS2554` au
    // compilateur sur chaque appel, ce qu'un cliquet du dépôt compte
    // (`tsc-never-loaded-tests-ratchet`).
    findMany: jest.fn(async (_args: { where: unknown; select: unknown }) =>
      links.map((link) => ({
        expiresAt: null,
        isActive: true,
        guestRevocationPendingAt: null,
        ...link,
      })),
    ),
  },
});

/** Un porteur SANS COMPTE — `userId: null`, ce que la porte EXIGE de savoir. */
const guest = (id: string, shareLinkId: string | null, joinedAt?: Date): TestRow => ({
  id,
  userId: null,
  shareLinkId,
  ...(joinedAt ? { joinedAt } : {}),
});

/** Un INSCRIT entré par lien — `type: 'user'`, `shareLinkId` posé pour toujours. */
const member = (id: string, shareLinkId: string | null): TestRow => ({ id, userId: `u-${id}`, shareLinkId });

/**
 * Les lignes de ce fichier sont des PARTICIPATIONS au sens de la porte, plus un
 * `id` pour les nommer : le type est écrit, pas effacé par un `as never` — une
 * conversion depuis `ShareLinkBoundParticipant` vers `{ id: string }` rend
 * `TS2352`, que le cliquet des erreurs non muettes compte.
 */
type TestRow = ShareLinkBoundParticipant & { readonly id: string };

const keptIds = async (prisma: unknown, rows: readonly TestRow[]) =>
  (await withoutExpiredShareLinks(prisma as never, rows, NOW)).map((row) => row.id);

describe('withoutExpiredShareLinks — les quatre morts du lien, par population', () => {
  it('retire le porteur SANS COMPTE d’un lien FERMÉ, et garde l’inscrit', async () => {
    const prisma = linkPrisma([{ id: 'l-closed', isActive: false }]);
    expect(await keptIds(prisma, [
      guest('p-guest', 'l-closed'),
      member('p-member', 'l-closed'),
      guest('p-no-link', null),
    ])).toEqual(['p-member', 'p-no-link']);
  });

  it('retire le porteur SANS COMPTE d’un lien SUPPRIMÉ, et garde l’inscrit', async () => {
    const prisma = linkPrisma([]);
    expect(await keptIds(prisma, [
      guest('p-guest', 'l-gone'),
      member('p-member', 'l-gone'),
    ])).toEqual(['p-member']);
  });

  it('retire le porteur SANS COMPTE entré AVANT une révocation en attente', async () => {
    const pendingAt = new Date(NOW.getTime() - 60_000);
    const prisma = linkPrisma([{ id: 'l-pending', guestRevocationPendingAt: pendingAt }]);
    expect(await keptIds(prisma, [
      guest('p-before', 'l-pending', new Date(pendingAt.getTime() - 1)),
      guest('p-after', 'l-pending', new Date(pendingAt.getTime() + GUEST_ADMISSION_CLOCK_MARGIN_MS + 1)),
      member('p-member', 'l-pending'),
    ])).toEqual(['p-after', 'p-member']);
  });

  it('s’ABSTIENT quand la date d’admission n’est pas PROJETÉE — la marque seule ne prouve rien', async () => {
    // Audit adversarial de #20896. Aucun des trois `select` d'audience socket ne
    // porte `joinedAt` : un fail-closed ici s'exécute sur le chemin NOMINAL et
    // éjecte le porteur entré APRÈS la réouverture du lien, que la garde commune
    // admet. L'état (lien ACTIF + marque posée) est atteignable et persistant —
    // aucune des trois réouvertures ne lève la marque.
    const prisma = linkPrisma([{ id: 'l-pending', guestRevocationPendingAt: new Date(NOW.getTime() - 60_000) }]);
    expect(await keptIds(prisma, [guest('p-unprojected', 'l-pending')])).toEqual(['p-unprojected']);
  });

  it('traite une date NULLE comme NON LUE — `@default(now())` : une ligne vivante en a toujours une', async () => {
    // Seconde passe de l'audit : discriminer sur la PRÉSENCE DE LA CLÉ laissait
    // `{ joinedAt: undefined }` — ce que produit le `spread` le plus anodin —
    // rendre le fail-closed quand l'omission rendait l'abstention, deux formes
    // TYPE-IDENTIQUES que `tsc` ne peut pas séparer. Cette porte lit donc la
    // VALEUR en égalité lâche, et le fail-closed sur une ligne ABÎMÉE reste chez
    // `guestAccessEnd`, le seul site qui lit la ligne pour elle-même.
    const prisma = linkPrisma([{ id: 'l-pending', guestRevocationPendingAt: new Date(NOW.getTime() - 60_000) }]);
    const nulle = { id: 'p-null', userId: null, shareLinkId: 'l-pending', joinedAt: null };
    const absente = { id: 'p-absent', userId: null, shareLinkId: 'l-pending' };
    expect(await keptIds(prisma, [nulle, absente])).toEqual(['p-null', 'p-absent']);
  });

  it('mais une date LUE et antérieure à la marque écarte bien le porteur visé', async () => {
    const pendingAt = new Date(NOW.getTime() - 60_000);
    const prisma = linkPrisma([{ id: 'l-pending', guestRevocationPendingAt: pendingAt }]);
    expect(await keptIds(prisma, [guest('p-visé', 'l-pending', new Date(pendingAt.getTime() - 1))])).toEqual([]);
  });

  it('une marque sur un lien FERMÉ n’a pas besoin de date : `closed` tranche avant', async () => {
    const prisma = linkPrisma([
      { id: 'l-closed-pending', isActive: false, guestRevocationPendingAt: new Date(NOW.getTime() - 60_000) },
    ]);
    expect(await keptIds(prisma, [guest('p-guest', 'l-closed-pending')])).toEqual([]);
  });

  it('retire les DEUX populations quand le lien est ÉCHU — régime inchangé', async () => {
    const prisma = linkPrisma([{ id: 'l-old', expiresAt: new Date(NOW.getTime() - 1) }]);
    expect(await keptIds(prisma, [
      guest('p-guest', 'l-old'),
      member('p-member', 'l-old'),
    ])).toEqual([]);
  });

  it('garde les deux populations sous un lien VIVANT', async () => {
    const prisma = linkPrisma([{ id: 'l-live', expiresAt: new Date(NOW.getTime() + 60_000) }]);
    expect(await keptIds(prisma, [
      guest('p-guest', 'l-live'),
      member('p-member', 'l-live'),
    ])).toEqual(['p-guest', 'p-member']);
  });

  it('lit le lien d’entrée par son REPLI de session quand la colonne est nulle (#10440)', async () => {
    const prisma = linkPrisma([{ id: 'l-closed', isActive: false }]);
    const rows = [
      { id: 'p-session', userId: null, shareLinkId: null, anonymousSession: { shareLinkId: 'l-closed' } },
      { id: 'p-plain', userId: null, shareLinkId: null, anonymousSession: null },
    ];
    expect(await keptIds(prisma, rows)).toEqual(['p-plain']);
  });

  it('demande les quatre colonnes de la LOI, jamais une liste locale', async () => {
    const prisma = linkPrisma([{ id: 'l-live' }]);
    await keptIds(prisma, [guest('p-guest', 'l-live')]);
    expect(prisma.conversationShareLink.findMany).toHaveBeenCalledWith({
      where: { id: { in: ['l-live'] } },
      select: { id: true, expiresAt: true, isActive: true, guestRevocationPendingAt: true },
    });
  });

  it('n’ouvre AUCUNE lecture quand personne n’est entré par lien', async () => {
    const prisma = linkPrisma([]);
    expect(await keptIds(prisma, [member('p-member', null), guest('p-guest', null)]))
      .toEqual(['p-member', 'p-guest']);
    expect(prisma.conversationShareLink.findMany).not.toHaveBeenCalled();
  });

  it('ferme TOUT porteur de lien quand la lecture des liens tombe', async () => {
    const prisma = { conversationShareLink: { findMany: jest.fn(async () => { throw new Error('down'); }) } };
    expect(await keptIds(prisma, [
      guest('p-guest', 'l1'),
      member('p-member', 'l1'),
      guest('p-no-link', null),
    ])).toEqual(['p-no-link']);
  });

  it('traite un `userId` ABSENT comme un porteur SANS COMPTE — Prisma n’écrit pas la colonne qu’on ne lui donne pas', async () => {
    // `link-admission-guest.ts` crée l'invité sans `userId` : la colonne est
    // absente du document, pas `null`. Un discriminant strict (`!== null`) ferait
    // de ce lot un NO-OP en production, sous des témoins verts — les doubles
    // Prisma rendant le `null` explicite qu'on leur donne.
    const prisma = linkPrisma([{ id: 'l-closed', isActive: false }]);
    expect(await keptIds(prisma, [{ id: 'p-unset', shareLinkId: 'l-closed' }])).toEqual([]);
  });
});
