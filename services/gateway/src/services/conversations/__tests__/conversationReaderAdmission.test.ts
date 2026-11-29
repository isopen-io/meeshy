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
 * **Le double ÉVALUE le `where`** — la clause ET la portée. Un double qui rend
 * ses lignes quoi qu'on lui demande certifie une garde absente sans la
 * regarder : mesuré trois fois pendant #20897, et c'est ce qui a laissé la
 * portée de #21029 sans témoin.
 */
const prismaAvec = (lignes: readonly Ligne[]) => {
  const reads: any[] = [];
  return {
    reads,
    prisma: {
      participant: {
        findMany: jest.fn<any>(async (args: any) => {
          reads.push(args);
          const where = args?.where ?? {};
          return lignes.filter((l) => {
            if (where.conversationId !== undefined && l.conversationId !== where.conversationId) return false;
            if (where.userId !== undefined && l.userId !== where.userId) return false;
            if (where.isActive !== undefined && (l.isActive ?? true) !== where.isActive) return false;
            // `PARTICIPATION_VIVANTE` porte l'`OR` de `bannedAt` : une ligne
            // BANNIE ne doit apparier aucune de ses deux branches.
            if (Array.isArray(where.OR) && l.bannedAt instanceof Date) return false;
            return true;
          });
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
    const { prisma } = prismaAvec([{ id: 'p', conversationId: CONV, userId: USER }]);

    await expect(readerAdmittedToConversation(prisma, { conversationId: CONV, userId: USER, now: NOW })).resolves.toBe(true);
  });

  it('refuse le membre dont la seule ligne est BANNIE', async () => {
    const { prisma } = prismaAvec([{ id: 'p', conversationId: CONV, userId: USER, bannedAt: JADIS }]);

    await expect(readerAdmittedToConversation(prisma, { conversationId: CONV, userId: USER, now: NOW })).resolves.toBe(false);
  });

  it('refuse l’inscrit entré par un lien ÉCHU', async () => {
    const { prisma } = prismaAvec([{ id: 'p', conversationId: CONV, userId: USER, shareLinkId: 'lnk-echu' }]);

    await expect(readerAdmittedToConversation(prisma, { conversationId: CONV, userId: USER, now: NOW })).resolves.toBe(false);
  });

  it('admet encore celui dont le lien est VIVANT', async () => {
    const { prisma } = prismaAvec([{ id: 'p', conversationId: CONV, userId: USER, shareLinkId: 'lnk-vivant' }]);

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
      { id: 'p-ici', conversationId: CONV, userId: USER, shareLinkId: 'lnk-echu' },
      { id: 'p-ailleurs', conversationId: AUTRE_CONV, userId: USER, shareLinkId: null },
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
      { id: 'p-echu', conversationId: CONV, userId: USER, shareLinkId: 'lnk-echu' },
      { id: 'p-plein', conversationId: CONV, userId: USER, shareLinkId: null },
    ]);

    await expect(readerAdmittedToConversation(prisma, { conversationId: CONV, userId: USER, now: NOW })).resolves.toBe(true);
  });

  it('DEMANDE la projection que les deux lois exigent, et borne sa lecture', async () => {
    const { prisma, reads } = prismaAvec([{ id: 'p', conversationId: CONV, userId: USER }]);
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
});
