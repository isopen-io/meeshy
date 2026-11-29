/**
 * #20906 — les QUATRE morts d'un lien de partage, à la porte des FICHIERS.
 *
 * Le dépôt avait déjà la loi complète : `guestAccessEnd` juge l'échéance, la
 * fermeture, la suppression et la révocation différée, et les deux résolutions
 * de session l'appellent. **La porte des fichiers et des audiences ne lisait que
 * l'ÉCHÉANCE**, si bien qu'un lien fermé par un admin répondait « admis » à ses
 * quatre consommateurs — dont la route qui sert les OCTETS d'un fichier.
 *
 * Ces témoins portent sur `withoutClosedShareLinks`, le site unique, et un
 * cinquième vérifie que la loi partagée est bien celle des sessions.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';

import { withoutClosedShareLinks } from '../fileReaderAdmission';
import { guestAccessEnd } from '../../guestAccessEnd';
import { shareLinkStillAdmits, SHARE_LINK_ADMISSION_SELECT } from '../../shareLinkReadGate';

const NOW = new Date('2026-11-29T12:00:00.000Z');
const ENTRE = new Date('2026-11-01T00:00:00.000Z');
const LINK = 'lien-1';

type Row = { readonly id: string; readonly shareLinkId: string | null; readonly joinedAt: Date | null };

const invite = (over: Partial<Row> = {}): Row => ({ id: 'p-invite', shareLinkId: LINK, joinedAt: ENTRE, ...over });
const membre = (): Row => ({ id: 'p-membre', shareLinkId: null, joinedAt: ENTRE });

const prismaWith = (link: Record<string, unknown> | null) => ({
  conversationShareLink: {
    findMany: jest.fn(async () => (link === null ? [] : [{ id: LINK, ...link }])),
  },
});

const admis = async (link: Record<string, unknown> | null, rows: readonly Row[] = [membre(), invite()]) =>
  (await withoutClosedShareLinks(prismaWith(link) as never, rows, NOW)).map((row) => row.id);

const LIEN_SAIN = { expiresAt: null, isActive: true, guestRevocationPendingAt: null };

describe('#20906 — les quatre morts d\'un lien ferment la porte des fichiers', () => {
  it('un lien SAIN admet l\'invité', async () => {
    expect(await admis(LIEN_SAIN)).toEqual(['p-membre', 'p-invite']);
  });

  it('ÉCHÉANCE passée ⇒ fermé (le seul cas que la porte lisait avant)', async () => {
    expect(await admis({ ...LIEN_SAIN, expiresAt: new Date('2026-11-28T00:00:00.000Z') })).toEqual(['p-membre']);
  });

  it('lien FERMÉ (`isActive: false`) ⇒ fermé — fermeture par l\'hôte ou un admin', async () => {
    expect(await admis({ ...LIEN_SAIN, isActive: false })).toEqual(['p-membre']);
  });

  it('ligne SUPPRIMÉE ⇒ fermé — elle n\'était dans aucun ensemble d\'« échus »', async () => {
    expect(await admis(null)).toEqual(['p-membre']);
  });

  it('révocation DIFFÉRÉE en attente ⇒ fermé pour qui est entré AVANT', async () => {
    expect(await admis({ ...LIEN_SAIN, guestRevocationPendingAt: new Date('2026-11-15T00:00:00.000Z') })).toEqual(['p-membre']);
  });

  it('révocation DIFFÉRÉE ⇒ l\'invité entré APRÈS la marge reste admis', async () => {
    const pendingAt = new Date('2026-11-15T00:00:00.000Z');
    const apres = new Date(pendingAt.getTime() + 60_000);
    expect(
      await admis({ ...LIEN_SAIN, guestRevocationPendingAt: pendingAt }, [membre(), invite({ joinedAt: apres })]),
    ).toEqual(['p-membre', 'p-invite']);
  });

  /**
   * `joinedAt` ne décide QUE sous une révocation en attente, et il y est
   * fail-closed. Un appelant qui ne le projette pas est donc sûr au cas nominal
   * et STRICT dans la fenêtre d'une fermeture — jamais laxiste. C'est ce qui
   * rend la projection élargie recommandée sans être obligatoire.
   */
  it('une date d\'entrée NON PROJETÉE est stricte sous une révocation, et sans effet sinon', async () => {
    const pendingAt = new Date('2026-11-15T00:00:00.000Z');
    const sansDate = [membre(), invite({ joinedAt: null })];

    expect(await admis({ ...LIEN_SAIN, guestRevocationPendingAt: pendingAt }, sansDate)).toEqual(['p-membre']);
    expect(await admis(LIEN_SAIN, sansDate)).toEqual(['p-membre', 'p-invite']);
  });

  it('FAIL-CLOSED : une lecture de liens qui lève écarte TOUT porteur de lien', async () => {
    const prisma = { conversationShareLink: { findMany: jest.fn(async () => { throw new Error('mongo down'); }) } };

    const served = await withoutClosedShareLinks(prisma as never, [membre(), invite()], NOW);

    expect(served.map((row) => row.id)).toEqual(['p-membre']);
  });

  it('ZÉRO requête quand personne n\'est entré par un lien', async () => {
    const prisma = prismaWith(LIEN_SAIN);

    await withoutClosedShareLinks(prisma as never, [membre()], NOW);

    expect(prisma.conversationShareLink.findMany).not.toHaveBeenCalled();
  });

  it('DEMANDE les quatre colonnes — sans elles, la loi ne juge que la date', async () => {
    const prisma = prismaWith(LIEN_SAIN);

    await withoutClosedShareLinks(prisma as never, [invite()], NOW);

    const [args] = (prisma.conversationShareLink.findMany as jest.Mock<any>).mock.calls[0] as [any];
    expect(args.select).toEqual(SHARE_LINK_ADMISSION_SELECT);
    expect(Object.keys(SHARE_LINK_ADMISSION_SELECT).sort()).toEqual(
      ['expiresAt', 'guestRevocationPendingAt', 'id', 'isActive'],
    );
  });
});

/**
 * Le point de la CONVERGENCE : les sessions et les fichiers jugent par la MÊME
 * loi. Sans ce témoin, les deux pourraient re-divergier sans que rien ne
 * rougisse — c'est précisément ce qui s'est passé pendant toute la vie de
 * `guestAccessEnd`.
 */
describe('#20906 — les sessions et les fichiers jugent par la MÊME loi', () => {
  const vivante = { isActive: true, bannedAt: null, joinedAt: ENTRE };

  it.each([
    ['échéance', { expiresAt: new Date('2026-11-28T00:00:00.000Z'), isActive: true, guestRevocationPendingAt: null }],
    ['fermeture', { expiresAt: null, isActive: false, guestRevocationPendingAt: null }],
    ['révocation différée', { expiresAt: null, isActive: true, guestRevocationPendingAt: new Date('2026-11-15T00:00:00.000Z') }],
  ])('%s : la porte des fichiers refuse exactement quand la session refuse', (_nom, link) => {
    const parLaPorte = shareLinkStillAdmits(link as never, ENTRE, NOW);
    const parLaSession = guestAccessEnd({
      linkExpiresAt: (link as any).expiresAt ?? null,
      linkIsActive: (link as any).isActive,
      linkRevocationPendingAt: (link as any).guestRevocationPendingAt ?? null,
      linkMissing: false,
      participation: vivante,
      now: NOW,
    });

    expect(parLaPorte).toBe(parLaSession === null);
  });

  it('ligne SUPPRIMÉE : les deux refusent aussi', () => {
    expect(shareLinkStillAdmits({ missing: true }, ENTRE, NOW)).toBe(false);
    expect(
      guestAccessEnd({
        linkExpiresAt: null,
        linkIsActive: null,
        linkRevocationPendingAt: null,
        linkMissing: true,
        participation: vivante,
        now: NOW,
      }),
    ).toBe('revoked');
  });
});
