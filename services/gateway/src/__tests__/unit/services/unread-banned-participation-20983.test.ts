/**
 * #20983 — la MESURE du non-lu comptait pour un membre BANNI-mais-actif.
 *
 * C'est la seconde couche du même défaut : l'instantané de reconnexion
 * (`MeeshySocketIOManager._emitUnreadCountsSnapshot`) choisissait les
 * conversations sur `isActive` NU, et la mesure qu'il appelle ensuite les
 * recomptait sous la même clause nue. Garder la première sans la seconde
 * laisserait la loi inapplicable à tout autre appelant de la mesure — et
 * `GET /conversations` en est un.
 *
 * `PARTICIPATION_VIVANTE` = active ET jamais bannie. Une ligne
 * `isActive: true, bannedAt ≠ null` EXISTE en base : bannir un membre déjà
 * inactif n'écrit que `bannedAt`, et la migration de reprise n'a été exécutée
 * nulle part (`packages/shared/utils/participation-vivante.ts`).
 *
 * **La loi se juge en JS, pas dans le `where`** : sous MongoDB un
 * `bannedAt: null` n'apparie pas un document où le champ est ABSENT. Les
 * doubles de ce fichier portent donc les DEUX formes — colonne absente et
 * colonne explicitement nulle — parce qu'un filtre écrit `=== null` passerait
 * la seconde et exclurait la première, c'est-à-dire tout le monde.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { aggregateUnreadOver } from '../../helpers/unread-aggregate-double';

const CONV_LIVE = '507f1f77bcf86cd799439012';
const CONV_BANNED = '507f1f77bcf86cd799439013';
const USER = '507f1f77bcf86cd799439077';

/** Trois messages d'un TIERS : sans eux, « le compte est servi » serait un zéro qui se trouve être zéro. */
const WINDOW_ROWS = [
  { id: 'm-1', createdAt: new Date('2026-11-01T10:00:00.000Z'), senderId: 'p-someone-else' },
  { id: 'm-2', createdAt: new Date('2026-11-01T11:00:00.000Z'), senderId: 'p-someone-else' },
  { id: 'm-3', createdAt: new Date('2026-11-01T12:00:00.000Z'), senderId: 'p-someone-else' },
];

/**
 * Une base où tout répond. `participant.findMany` rend les lignes TELLES
 * QU'ELLES SONT en base, sans appliquer le `where` — c'est ce qui rend la loi
 * observable : si la production ne filtrait pas, elle compterait la bannie.
 */
function prismaWith(rows: readonly Record<string, unknown>[]) {
  return {
    participant: {
      findMany: jest.fn<any>().mockResolvedValue(rows),
      findFirst: jest.fn<any>().mockResolvedValue(null),
    },
    conversationReadCursor: {
      findMany: jest.fn<any>().mockResolvedValue([]),
      findUnique: jest.fn<any>().mockResolvedValue(null),
    },
    userConversationPreferences: {
      findFirst: jest.fn<any>().mockResolvedValue(null),
      findMany: jest.fn<any>().mockResolvedValue([]),
    },
    userMessageDeletion: { findMany: jest.fn<any>().mockResolvedValue([]) },
    message: {
      findMany: jest.fn<any>().mockResolvedValue(WINDOW_ROWS),
      aggregateRaw: jest.fn<any>(aggregateUnreadOver(async () => WINDOW_ROWS)),
      count: jest.fn<any>().mockResolvedValue(7),
    },
  };
}

const service = async (prisma: unknown) => {
  const { MessageReadStatusService } = await import('../../../services/MessageReadStatusService');
  return new MessageReadStatusService(prisma as never);
};

/** Jamais bannie : la colonne n'existe PAS dans le document. */
const liveRow = { id: 'p-live', userId: USER, conversationId: CONV_LIVE, joinedAt: null };
const bannedRow = {
  id: 'p-banned',
  userId: USER,
  conversationId: CONV_BANNED,
  joinedAt: null,
  bannedAt: new Date('2026-11-01T00:00:00.000Z'),
};

describe('#20983 — la mesure du non-lu ne compte pas une participation BANNIE', () => {
  beforeEach(() => jest.resetModules());

  it('ne PROUVE pas le compte de la conversation dont le lecteur est banni', async () => {
    const prisma = prismaWith([liveRow, bannedRow]);
    const svc = await service(prisma);

    const measured = await svc.measureUnreadCountsForUser(USER, [CONV_LIVE, CONV_BANNED]);

    // La conversation bannie n'est pas PROUVÉE : l'instantané de reconnexion
    // filtre sur `unproven` et se taira donc pour elle, et la projection
    // d'affichage de `GET /conversations` lui sert son repli — zéro. Les deux
    // consommateurs se comportent correctement, et la posture est la
    // conservatrice : se TAIRE, jamais affirmer.
    expect(measured.unproven.has(CONV_BANNED)).toBe(true);
    expect(measured.complete).toBe(false);
    expect(measured.counts.get(CONV_BANNED)).toBe(0);
    // Et la vivante, elle, est comptée — un compte NON NUL : sans cette moitié
    // le témoin passerait pour une mesure qui ne compte plus rien du tout.
    expect(measured.counts.get(CONV_LIVE)).toBeGreaterThan(0);
    expect(measured.unproven.has(CONV_LIVE)).toBe(false);
  });

  it('PROJETTE `bannedAt` — sans la colonne, le filtre serait mort en production', async () => {
    const prisma = prismaWith([liveRow]);
    const svc = await service(prisma);

    await svc.measureUnreadCountsForUser(USER, [CONV_LIVE]);

    // Un double Prisma rend ce qu'on lui dit quel que soit son `select` : sans
    // ce témoin, le filtre en JS resterait vert en étant MORT en production,
    // `row.bannedAt` y valant `undefined` — « jamais banni » — pour tout le
    // monde.
    expect(prisma.participant.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ select: expect.objectContaining({ bannedAt: true }) })
    );
  });

  it('compte une participation DÉBANNIE, dont la colonne est explicitement nulle', async () => {
    const unbanned = { id: 'p-unbanned', userId: USER, conversationId: CONV_BANNED, joinedAt: null, bannedAt: null };
    const prisma = prismaWith([liveRow, unbanned]);
    const svc = await service(prisma);

    const measured = await svc.measureUnreadCountsForUser(USER, [CONV_LIVE, CONV_BANNED]);

    // Les DEUX formes de « pas banni » comptent. Un filtre `=== null` aurait
    // exclu la ligne du haut (colonne ABSENTE) ; un filtre `!bannedAt` aurait
    // accepté n'importe quelle valeur falsy. `== null` dit exactement les deux
    // formes, et rien d'autre.
    // La propriété, pas un nombre magique : les deux formes de « pas banni »
    // sont comptées, du MÊME compte, et le verdict est complet. Épingler la
    // valeur exacte reviendrait à épingler le chemin de comptage que le double
    // se trouve emprunter, pas la loi que ce lot pose.
    expect(measured.counts.get(CONV_LIVE)).toBeGreaterThan(0);
    expect(measured.counts.get(CONV_BANNED)).toBe(measured.counts.get(CONV_LIVE));
    expect(measured.complete).toBe(true);
  });

  /**
   * L'ANOMALIE reste distincte de la loi, et c'est ce qui empêche ce lot de
   * changer le sens d'un verdict existant : « aucune ligne du tout » est un
   * défaut de données que #20825 a instruit, pas un bannissement. Le test le
   * gèle pour que le filtre neuf ne vienne pas s'y confondre.
   */
  it('garde « aucune participation du tout » comme une ANOMALIE, pas comme un bannissement', async () => {
    const prisma = prismaWith([]);
    const svc = await service(prisma);

    const measured = await svc.measureUnreadCountsForUser(USER, [CONV_LIVE]);

    expect(measured.complete).toBe(false);
    expect(measured.unproven.has(CONV_LIVE)).toBe(true);
  });
});
