/**
 * `readerAdmittedToConversation` — l'unité qui tient la lecture, les deux lois,
 * et la PORTÉE (#21037).
 *
 * Elle existe parce que trois sites du seul sous-système des mentions ont posé
 * cette question le 2026-11-29 et l'ont posée différemment : `isActive` nu,
 * `PARTICIPATION_VIVANTE` sans le lien, et la loi complète. Les témoins
 * ci-dessous gardent les TROIS dimensions qu'un site peut perdre — la clause, la
 * projection, la portée — parce que c'est cette troisième que l'audit
 * adversarial de #21029 a mesurée inerte sous mutation (64 témoins verts).
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';

import { matchesMongoWhere, type MongoDocument } from '../../../__tests__/helpers/mongo-where';
import { readerAdmittedToConversation } from '../conversationReaderAdmission';

const CONV = 'c-1';
const AUTRE_CONV = 'c-2';
const USER = 'u-bob';
const NOW = new Date('2026-11-29T12:00:00.000Z');
const JADIS = new Date('2026-11-01T00:00:00.000Z');
const PLUS_TARD = new Date('2099-01-01T00:00:00.000Z');

type Ligne = {
  readonly id: string;
  readonly conversationId: string;
  readonly userId: string | null;
  readonly isActive?: boolean;
  readonly bannedAt?: Date | null;
  readonly shareLinkId?: string | null;
};

/**
 * Une ligne NOMINALE, colonnes POSÉES. `bannedAt: null` est explicite parce
 * qu'ABSENT et NULL ne sont pas la même chose sous MongoDB — c'est la raison
 * d'être d'`unsetOrNull`, et une fixture qui omet la colonne n'exerce qu'une
 * branche de l'`OR` de la loi.
 */
const ligne = (p: Partial<Ligne> = {}): Ligne => ({
  id: 'p', conversationId: CONV, userId: USER, isActive: true, bannedAt: null, shareLinkId: null, ...p,
});

/**
 * **Le double ÉVALUE le `where` par le helper PARTAGÉ**, `matchesMongoWhere` —
 * mesuré contre un vrai `mongo:8` (#8309) — et jamais par une interprétation
 * écrite à la main ici.
 *
 * La première version de ce fichier l'interprétait à la main, et son raccourci
 * sur l'`OR` de `bannedAt` jugeait la PRÉSENCE de la clé au lieu de ses
 * BRANCHES. Mesuré par l'audit adversarial de #21037 : on pouvait RETOURNER la
 * loi entière — `OR: [{ bannedAt: { isSet: true } }, { bannedAt: { not: null } }]`,
 * donc n'admettre QUE les bannis — et laisser **145 témoins VERTS**. Le dépôt
 * écrit déjà la règle : « la garde de bannissement se reconnaît par une LISTE
 * BLANCHE de formes, jamais par le mot `bannedAt` » ; ce raccourci était plus
 * faible encore, puisqu'il ne regardait même pas la forme.
 *
 * `matchesMongoWhere` JETTE sur une forme qu'il ne connaît pas, au lieu de
 * l'ignorer — c'est la propriété qui transforme un double en instrument.
 *
 * Et le `take` est HONORÉ : sans cela, `READER_ROWS_CAP` est un jeton que rien
 * ne garde, alors que le doc-comment de l'unité le défend sur un paragraphe
 * entier (mesuré : `2 → 1` laissait 145 témoins verts).
 */
const prismaAvec = (lignes: readonly Ligne[]) => {
  const reads: any[] = [];
  return {
    reads,
    prisma: {
      participant: {
        findMany: jest.fn<any>(async (args: any) => {
          reads.push(args);
          const retenues = lignes.filter((l) => matchesMongoWhere(l as MongoDocument, args?.where ?? {}));
          return typeof args?.take === 'number' ? retenues.slice(0, args.take) : retenues;
        }),
      },
      conversationShareLink: {
        findMany: jest.fn<any>(async (args: any) => {
          const voulus: string[] = args?.where?.id?.in ?? [];
          return [
            { id: 'lnk-echu', expiresAt: JADIS, isActive: true, guestRevocationPendingAt: null },
            { id: 'lnk-vivant', expiresAt: PLUS_TARD, isActive: true, guestRevocationPendingAt: null },
          ].filter((l) => voulus.includes(l.id));
        }),
      },
    } as never,
  };
};

describe('readerAdmittedToConversation', () => {
  it('admet le membre vivant sans lien', async () => {
    const { prisma } = prismaAvec([ligne()]);

    await expect(readerAdmittedToConversation(prisma, { conversationId: CONV, userId: USER, now: NOW })).resolves.toBe(true);
  });

  it('refuse le membre dont la seule ligne est BANNIE', async () => {
    const { prisma } = prismaAvec([ligne({ bannedAt: JADIS })]);

    await expect(readerAdmittedToConversation(prisma, { conversationId: CONV, userId: USER, now: NOW })).resolves.toBe(false);
  });

  it('refuse l’inscrit entré par un lien ÉCHU', async () => {
    const { prisma } = prismaAvec([ligne({ shareLinkId: 'lnk-echu' })]);

    await expect(readerAdmittedToConversation(prisma, { conversationId: CONV, userId: USER, now: NOW })).resolves.toBe(false);
  });

  it('admet encore celui dont le lien est VIVANT', async () => {
    const { prisma } = prismaAvec([ligne({ shareLinkId: 'lnk-vivant' })]);

    await expect(readerAdmittedToConversation(prisma, { conversationId: CONV, userId: USER, now: NOW })).resolves.toBe(true);
  });

  it('refuse FERMÉ quand le lecteur n’a AUCUNE ligne — « pas de ligne » ne veut pas dire « rien ne s’oppose »', async () => {
    const { prisma } = prismaAvec([]);

    await expect(readerAdmittedToConversation(prisma, { conversationId: CONV, userId: USER, now: NOW })).resolves.toBe(false);
  });

  /**
   * **LA PORTÉE.** Sans `conversationId` dans le `where`, la lecture rendrait la
   * ligne de l'AUTRE conversation — sans lien, donc admise sans même une
   * requête — et la porte serait inerte pour quiconque a un autre fil.
   */
  it('ne juge QUE la conversation demandée, pas les autres participations du lecteur', async () => {
    const { prisma } = prismaAvec([
      ligne({ id: 'p-ici', shareLinkId: 'lnk-echu' }),
      ligne({ id: 'p-ailleurs', conversationId: AUTRE_CONV }),
    ]);

    await expect(readerAdmittedToConversation(prisma, { conversationId: CONV, userId: USER, now: NOW })).resolves.toBe(false);
  });

  /**
   * La polarité de la loi du lien : elle ouvre un DROIT, donc on accorde dès
   * qu'UNE ligne accorde — l'inverse de la demande en attente, qui est une
   * RESTRICTION. C'est pourquoi la lecture est au PLURIEL malgré la clé unique.
   */
  it('admet dès qu’UNE ligne de cette conversation admet', async () => {
    const { prisma } = prismaAvec([
      ligne({ id: 'p-echu', shareLinkId: 'lnk-echu' }),
      ligne({ id: 'p-plein' }),
    ]);

    await expect(readerAdmittedToConversation(prisma, { conversationId: CONV, userId: USER, now: NOW })).resolves.toBe(true);
  });

  it('DEMANDE la projection que les deux lois exigent, et borne sa lecture', async () => {
    const { prisma, reads } = prismaAvec([ligne()]);
    await readerAdmittedToConversation(prisma, { conversationId: CONV, userId: USER, now: NOW });

    expect(reads).toHaveLength(1);
    expect(reads[0].select).toMatchObject({
      userId: true,
      shareLinkId: true,
      anonymousSession: { select: { shareLinkId: true } },
    });
    expect(reads[0].where).toMatchObject({ conversationId: CONV, userId: USER, isActive: true });
    expect(Array.isArray(reads[0].where.OR)).toBe(true);
  });

  /**
   * **La moitié `isActive` de la loi, qui n'avait aucun témoin de VALEUR.**
   * Retirer `isActive: true` du `where` ne faisait tomber que le témoin de
   * FORME. Or la population concernée — celui qui a QUITTÉ le fil ou l'a
   * supprimé pour lui — est la plus nombreuse des trois que la loi retient.
   */
  it('refuse le membre dont la ligne n’est plus ACTIVE', async () => {
    const { prisma } = prismaAvec([ligne({ isActive: false })]);

    await expect(readerAdmittedToConversation(prisma, { conversationId: CONV, userId: USER, now: NOW })).resolves.toBe(false);
  });

  /**
   * **Le `take`, que rien ne gardait.** `READER_ROWS_CAP = 2` est défendu sur un
   * paragraphe entier par le doc-comment de l'unité — la loi du lien juge
   * l'ENSEMBLE des lignes, donc tronquer à 1 refuserait à tort le lecteur que
   * seule sa SECONDE ligne admet — et le ramener à 1 laissait 145 témoins
   * verts, parce qu'aucun double n'honorait `take`. Celui-ci l'honore, et ce
   * témoin ORDONNE les lignes pour que la troncature morde.
   */
  it('lit assez de lignes pour que la SECONDE puisse admettre', async () => {
    const { prisma, reads } = prismaAvec([
      ligne({ id: 'p-echu', shareLinkId: 'lnk-echu' }),
      ligne({ id: 'p-plein' }),
    ]);

    await expect(readerAdmittedToConversation(prisma, { conversationId: CONV, userId: USER, now: NOW })).resolves.toBe(true);
    expect(reads[0].take).toBeGreaterThanOrEqual(2);
  });
});
