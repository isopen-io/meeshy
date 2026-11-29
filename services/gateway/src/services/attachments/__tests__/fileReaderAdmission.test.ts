/**
 * #9600 / #9646 — UN prédicat dit qui peut lire un fichier protégé, et il sert
 * les deux côtés : la route qui le SERT (adresse signée, par identifiant) et la
 * remise temps réel qui DISTRIBUE ses adresses signées. Membre actif, jamais
 * banni (la colonne absente vaut « jamais banni »), et dont le lien de partage
 * d'entrée n'est pas échu.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';

import { ADMITTED_FILE_READER_WHERE, withoutClosedShareLinks } from '../fileReaderAdmission';

const NOW = new Date('2026-10-08T10:00:00.000Z');

describe('ADMITTED_FILE_READER_WHERE', () => {
  it('exige un participant actif, et la colonne de bannissement absente ou nulle', () => {
    expect(ADMITTED_FILE_READER_WHERE).toEqual({
      isActive: true,
      OR: [{ bannedAt: null }, { bannedAt: { isSet: false } }],
    });
  });
});

describe('withoutClosedShareLinks', () => {
  /**
   * Le double rend les QUATRE colonnes de `SHARE_LINK_ADMISSION_SELECT`, pas
   * seulement l'échéance (audit adversarial de #20906, C2). Un double qui en
   * omettait une faisait traverser la loi neuve EXACTEMENT comme l'ancienne —
   * `undefined` n'étant ni `false` ni une marque — et personne ne le voyait.
   */
  const linkPrisma = (links: Array<{ id: string; expiresAt: Date | null }>) => ({
    conversationShareLink: {
      findMany: jest.fn(async () =>
        links.map((link) => ({ isActive: true, guestRevocationPendingAt: null, ...link })),
      ),
    },
  });

  /** Les invités de ces témoins sont ANONYMES : les quatre morts les ferment (#20896). */
  const invite = (id: string, shareLinkId: string | null) => ({
    id,
    type: shareLinkId === null ? 'user' : 'anonymous',
    shareLinkId,
    joinedAt: new Date(NOW.getTime() - 86_400_000),
  });

  it('ne lit aucun lien quand personne n’est entré par lien', async () => {
    const prisma = linkPrisma([]);
    const kept = await withoutClosedShareLinks(prisma as never, [invite('p1', null)], NOW);
    expect(kept).toEqual([invite('p1', null)]);
    expect(prisma.conversationShareLink.findMany).not.toHaveBeenCalled();
  });

  /**
   * **Ce témoin GELAIT un défaut, et son titre le disait** : « garde celui dont
   * le lien a DISPARU ». Une ligne de lien supprimée n'était dans aucun
   * ensemble d'« échus », donc elle admettait — alors que toute suppression de
   * lien RÉVOQUE ses invités (#10492), et que la loi des sessions le dit depuis
   * toujours (`guestAccessEnd`, `linkMissing`). #20906 fait lire à cette porte
   * les QUATRE morts d'un lien ; la ligne disparue en est une.
   *
   * Un titre de témoin qui énumère ce qu'il GARDE est une affirmation comme une
   * autre : celle-ci était fausse, et elle a tenu parce qu'elle décrivait
   * fidèlement le code.
   */
  it('écarte un invité dont le lien est échu OU disparu, garde celui dont le lien vit', async () => {
    const prisma = linkPrisma([
      { id: 'l-old', expiresAt: new Date(NOW.getTime() - 1) },
      { id: 'l-live', expiresAt: new Date(NOW.getTime() + 60_000) },
    ]);
    const kept = await withoutClosedShareLinks(
      prisma as never,
      [invite('p-old', 'l-old'), invite('p-live', 'l-live'), invite('p-gone', 'l-gone'), invite('p-member', null)],
      NOW,
    );
    expect(kept.map((p) => p.id)).toEqual(['p-live', 'p-member']);
  });

  it('ferme tous les invités par lien quand la lecture des liens échoue', async () => {
    const prisma = { conversationShareLink: { findMany: jest.fn(async () => { throw new Error('down'); }) } };
    const kept = await withoutClosedShareLinks(
      prisma as never,
      [invite('p-guest', 'l1'), invite('p-member', null)],
      NOW,
    );
    expect(kept.map((p) => p.id)).toEqual(['p-member']);
  });
});
