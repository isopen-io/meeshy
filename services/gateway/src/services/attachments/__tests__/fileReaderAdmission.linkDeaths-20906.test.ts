/**
 * #20906 — les morts d'un lien de partage, à la porte des FICHIERS, et POUR QUI
 * chacune compte.
 *
 * Le dépôt avait déjà la loi complète pour les SESSIONS : `guestAccessEnd` juge
 * l'échéance, la fermeture, la suppression et la révocation différée. **La porte
 * des fichiers et des audiences ne lisait que l'ÉCHÉANCE**, si bien qu'un lien
 * fermé par un admin répondait « admis » à ses quatre consommateurs — dont la
 * route qui sert les OCTETS d'un fichier.
 *
 * **L'audit adversarial du lot a mesuré que la première rédaction expulsait la
 * mauvaise population.** Un lien admet des invités ANONYMES — que
 * `revokeShareLinkGuests` révoque, `shareLinkActiveGuestsWhere` portant
 * `type: 'anonymous'` — et des INSCRITS, que `link-admission.ts` appelle « un
 * membre à part entière » et que RIEN ne révoque. Les trois morts NEUVES ne
 * s'appliquaient donc, en pratique, qu'aux inscrits : ils perdaient le temps
 * réel, les octets et jusqu'aux entrées de FILE HORS LIGNE (que
 * `excludedQueueKeys` fait sauter, donc jamais créées, donc jamais remises)
 * pendant que `GET …/messages` continuait de leur servir le fil. Leur sort est
 * une décision produit ouverte (#20896) : jusqu'à ce qu'elle soit prise, seule
 * l'ÉCHÉANCE les ferme — l'état d'avant ce lot, à l'identique.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';

import { withoutClosedShareLinks, LINKED_READER_SELECT } from '../fileReaderAdmission';
import { guestAccessEnd } from '../../guestAccessEnd';
import {
  MISSING_SHARE_LINK,
  shareLinkStillAdmits,
  SHARE_LINK_ADMISSION_SELECT,
} from '../../shareLinkReadGate';

const NOW = new Date('2026-11-29T12:00:00.000Z');
const ENTRE = new Date('2026-11-01T00:00:00.000Z');
const ECHU = new Date('2026-11-28T00:00:00.000Z');
const MARQUE = new Date('2026-11-15T00:00:00.000Z');
const LINK = 'lien-1';

type Row = {
  readonly id: string;
  readonly type: string | null;
  readonly shareLinkId: string | null;
  readonly joinedAt: Date | null;
  readonly anonymousSession?: { readonly shareLinkId?: string | null } | null;
};

/** Un invité ANONYME entré par le lien : les quatre morts le ferment. */
const invite = (over: Partial<Row> = {}): Row => ({
  id: 'p-invite',
  type: 'anonymous',
  shareLinkId: LINK,
  joinedAt: ENTRE,
  ...over,
});

/**
 * Un INSCRIT entré par le lien — `link-admission.ts` pose `shareLinkId` sur une
 * ligne `type: 'user'`. Seule l'échéance le ferme (#20896).
 */
const inscritParLien = (over: Partial<Row> = {}): Row => ({
  id: 'p-inscrit',
  type: 'user',
  shareLinkId: LINK,
  joinedAt: ENTRE,
  ...over,
});

/** Un membre qui n'est pas entré par un lien : aucune mort ne le concerne. */
const membre = (): Row => ({ id: 'p-membre', type: 'user', shareLinkId: null, joinedAt: ENTRE });

const prismaWith = (link: Record<string, unknown> | null) => ({
  conversationShareLink: {
    findMany: jest.fn(async () => (link === null ? [] : [{ id: LINK, ...link }])),
  },
});

const admis = async (link: Record<string, unknown> | null, rows: readonly Row[] = [membre(), invite()]) =>
  (await withoutClosedShareLinks(prismaWith(link) as never, rows, NOW)).map((row) => row.id);

const LIEN_SAIN = { expiresAt: null, isActive: true, guestRevocationPendingAt: null };

describe('#20906 — les morts d\'un lien ferment la porte des fichiers pour l\'invité ANONYME', () => {
  it('un lien SAIN admet l\'invité', async () => {
    expect(await admis(LIEN_SAIN)).toEqual(['p-membre', 'p-invite']);
  });

  it('ÉCHÉANCE passée ⇒ fermé (le seul cas que la porte lisait avant)', async () => {
    expect(await admis({ ...LIEN_SAIN, expiresAt: ECHU })).toEqual(['p-membre']);
  });

  it('lien FERMÉ (`isActive: false`) ⇒ fermé — fermeture par l\'hôte ou un admin', async () => {
    expect(await admis({ ...LIEN_SAIN, isActive: false })).toEqual(['p-membre']);
  });

  it('ligne SUPPRIMÉE ⇒ fermé — elle n\'était dans aucun ensemble d\'« échus »', async () => {
    expect(await admis(null)).toEqual(['p-membre']);
  });

  it('révocation DIFFÉRÉE en attente ⇒ fermé pour qui est entré AVANT', async () => {
    expect(await admis({ ...LIEN_SAIN, guestRevocationPendingAt: MARQUE })).toEqual(['p-membre']);
  });

  it('révocation DIFFÉRÉE ⇒ l\'invité entré APRÈS la marge reste admis', async () => {
    const apres = new Date(MARQUE.getTime() + 60_000);
    expect(
      await admis({ ...LIEN_SAIN, guestRevocationPendingAt: MARQUE }, [membre(), invite({ joinedAt: apres })]),
    ).toEqual(['p-membre', 'p-invite']);
  });

  it('une date d\'entrée NULLE est stricte sous une révocation, et sans effet sinon', async () => {
    const sansDate = [membre(), invite({ joinedAt: null })];

    expect(await admis({ ...LIEN_SAIN, guestRevocationPendingAt: MARQUE }, sansDate)).toEqual(['p-membre']);
    expect(await admis(LIEN_SAIN, sansDate)).toEqual(['p-membre', 'p-invite']);
  });
});

/**
 * **La population que le lot ne décide PAS** — audit adversarial, C5. Ces
 * quatre témoins TOMBENT si quelqu'un étend les trois morts neuves à l'inscrit
 * sans passer par #20896, et ils nomment le prix : le contenu émis pendant
 * qu'il est hors ligne n'est pas DIFFÉRÉ, il n'existe pas.
 */
describe('#20896 — l\'INSCRIT entré par lien n\'est fermé que par l\'ÉCHÉANCE', () => {
  it('lien FERMÉ ⇒ l\'inscrit reste admis (rien ne le révoque, #3734)', async () => {
    expect(await admis({ ...LIEN_SAIN, isActive: false }, [inscritParLien()])).toEqual(['p-inscrit']);
  });

  it('ligne SUPPRIMÉE ⇒ l\'inscrit reste admis', async () => {
    expect(await admis(null, [inscritParLien()])).toEqual(['p-inscrit']);
  });

  it('révocation DIFFÉRÉE ⇒ l\'inscrit reste admis', async () => {
    expect(await admis({ ...LIEN_SAIN, guestRevocationPendingAt: MARQUE }, [inscritParLien()])).toEqual([
      'p-inscrit',
    ]);
  });

  it('ÉCHÉANCE passée ⇒ fermé, comme AVANT ce lot : la rétrocompatibilité', async () => {
    expect(await admis({ ...LIEN_SAIN, expiresAt: ECHU }, [inscritParLien()])).toEqual([]);
  });

  it('l\'ordre des tests le garantit : un lien ÉCHU et FERMÉ ferme aussi l\'inscrit', async () => {
    expect(await admis({ ...LIEN_SAIN, expiresAt: ECHU, isActive: false }, [inscritParLien()])).toEqual([]);
  });
});

/**
 * **Le repli de session, et c'est le constat le plus cher de l'audit (C1).** Le
 * lot écrivait que le lien se lisait « avec le repli
 * `anonymousSession.shareLinkId` » ; aucune des trois projections élargies ne
 * demandait `anonymousSession`, donc le repli ne se déclenchait jamais, donc la
 * ligne était « sans lien » — admise, les quatre morts comprises. La forme vit
 * en production (`historyFloor.ts` la documente, le service de nettoyage la
 * pagine).
 */
describe('#20906 — un lien porté par la SEULE session est jugé comme les autres', () => {
  const parLaSession = (over: Partial<Row> = {}): Row =>
    invite({ id: 'p-session', shareLinkId: null, anonymousSession: { shareLinkId: LINK }, ...over });

  it('lien FERMÉ ⇒ fermé, bien que la COLONNE du participant soit nulle', async () => {
    expect(await admis({ ...LIEN_SAIN, isActive: false }, [membre(), parLaSession()])).toEqual(['p-membre']);
  });

  it('lien SAIN ⇒ admis', async () => {
    expect(await admis(LIEN_SAIN, [membre(), parLaSession()])).toEqual(['p-membre', 'p-session']);
  });

  it('la lecture DEMANDE bien ce lien — sinon elle ne demande rien du tout', async () => {
    const prisma = prismaWith(LIEN_SAIN);

    await withoutClosedShareLinks(prisma as never, [parLaSession()], NOW);

    const [args] = (prisma.conversationShareLink.findMany as jest.Mock<any>).mock.calls[0] as [any];
    expect(args.where).toEqual({ id: { in: [LINK] } });
  });
});

describe('#20906 — ce que la porte lit, et ce qu\'elle coûte', () => {
  it('FAIL-CLOSED : une lecture de liens qui lève écarte TOUT porteur de lien', async () => {
    const prisma = { conversationShareLink: { findMany: jest.fn(async () => { throw new Error('mongo down'); }) } };

    const served = await withoutClosedShareLinks(prisma as never, [membre(), invite(), inscritParLien()], NOW);

    expect(served.map((row) => row.id)).toEqual(['p-membre']);
  });

  it('ZÉRO requête quand personne n\'est entré par un lien', async () => {
    const prisma = prismaWith(LIEN_SAIN);

    await withoutClosedShareLinks(prisma as never, [membre()], NOW);

    expect(prisma.conversationShareLink.findMany).not.toHaveBeenCalled();
  });

  /**
   * Un SUR-ENSEMBLE, jamais une égalité : épingler l'ensemble exact des clés
   * fait rougir le prochain élargissement LÉGITIME, et c'est la forme que ce
   * lot dénonce par ailleurs (audit, N4). Ce qui compte est qu'aucune des
   * quatre colonnes dont la loi dépend ne disparaisse.
   */
  it('DEMANDE les quatre colonnes de la loi — sans elles, elle ne juge que la date', async () => {
    const prisma = prismaWith(LIEN_SAIN);

    await withoutClosedShareLinks(prisma as never, [invite()], NOW);

    const [args] = (prisma.conversationShareLink.findMany as jest.Mock<any>).mock.calls[0] as [any];
    for (const colonne of Object.keys(SHARE_LINK_ADMISSION_SELECT)) {
      expect(args.select).toHaveProperty(colonne, true);
    }
  });

  /**
   * La projection du LECTEUR, celle que le lot avait recopiée à la main sur
   * trois sites en y oubliant `anonymousSession` et `type`. Elle vit désormais
   * AVEC la porte, et ce témoin dit ce dont la loi dépend — pas l'ensemble
   * exact des clés.
   */
  it('la projection du LECTEUR porte la population, le lien, la session et la date', () => {
    expect(LINKED_READER_SELECT).toMatchObject({
      type: true,
      shareLinkId: true,
      joinedAt: true,
      anonymousSession: { select: { shareLinkId: true } },
    });
  });
});

/**
 * Le point de la CONVERGENCE : les sessions et les fichiers jugent par la MÊME
 * loi.
 *
 * **Ce qu'il prouve, et ce qu'il ne prouve pas** (audit, N3) : `guestAccessEnd`
 * DÉLÈGUE à `shareLinkStillAdmits`, donc une mutation de la loi déplace les deux
 * côtés ensemble et ces témoins-ci survivent. Ils attestent l'ACCORD, qui est ce
 * qui a manqué pendant toute la vie de `guestAccessEnd` ; la JUSTESSE est
 * attestée par les deux `describe` du haut, dont sept tombent sous la mutation
 * « la loi admet toujours ».
 */
describe('#20906 — les sessions et les fichiers jugent par la MÊME loi', () => {
  const vivante = { isActive: true, bannedAt: null, joinedAt: ENTRE };

  it.each([
    ['échéance', { expiresAt: ECHU, isActive: true, guestRevocationPendingAt: null }],
    ['fermeture', { expiresAt: null, isActive: false, guestRevocationPendingAt: null }],
    ['révocation différée', { expiresAt: null, isActive: true, guestRevocationPendingAt: MARQUE }],
  ])('%s : la porte des fichiers refuse exactement quand la session refuse', (_nom, link) => {
    const parLaPorte = shareLinkStillAdmits(link as never, { joinedAt: ENTRE, kind: 'anonymous' }, NOW);
    const parLaSession = guestAccessEnd({
      linkExpiresAt: (link as any).expiresAt ?? null,
      linkRevocationPendingAt: (link as any).guestRevocationPendingAt ?? null,
      linkIsActive: (link as any).isActive ?? null,
      linkMissing: false,
      participation: vivante,
      now: NOW,
    });

    expect(parLaPorte).toBe(false);
    expect(parLaSession).not.toBeNull();
  });

  it('suppression : les deux refusent l\'invité anonyme', () => {
    expect(shareLinkStillAdmits(MISSING_SHARE_LINK, { joinedAt: ENTRE, kind: 'anonymous' }, NOW)).toBe(false);
    expect(
      guestAccessEnd({
        linkExpiresAt: null,
        linkRevocationPendingAt: null,
        linkIsActive: null,
        linkMissing: true,
        participation: vivante,
        now: NOW,
      }),
    ).toBe('revoked');
  });

  it('un lien SAIN : les deux admettent', () => {
    expect(shareLinkStillAdmits(LIEN_SAIN, { joinedAt: ENTRE, kind: 'anonymous' }, NOW)).toBe(true);
    expect(
      guestAccessEnd({
        linkExpiresAt: null,
        linkRevocationPendingAt: null,
        linkIsActive: true,
        linkMissing: false,
        participation: vivante,
        now: NOW,
      }),
    ).toBeNull();
  });
});
