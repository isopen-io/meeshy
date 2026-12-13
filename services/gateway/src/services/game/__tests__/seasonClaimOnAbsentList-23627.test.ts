/**
 * UNE ÉTAPE DE SAISON SE RÉCLAME MÊME SUR UNE SAISON SANS LA LISTE (#23627).
 *
 * `GameSeason.claimedSteps` porte `@default([])`, et ce défaut ne pose rien sur
 * les lignes qui PRÉCÈDENT la colonne — mesuré sur une liste jumelle : 796 des
 * 1 214 `CallSession` n'ont pas `invitedUserIds` malgré son défaut (#22268). Le
 * schéma l'écrit lui-même de la liste voisine de ce modèle : `creditedSteps` est
 * « absent d'une saison d'avant le sceau ».
 *
 * Sur une telle ligne, `NOT: { claimedSteps: { has: step } }` n'apparie RIEN
 * (#8309), donc l'`updateMany` comptait zéro, donc le service répondait « déjà
 * réclamée » et **la récompense était perdue pour toujours** : chaque nouvelle
 * tentative repassait par le même compte à zéro.
 *
 * Deux moitiés, et aucune ne subsume l'autre : le faux doit REPRODUIRE la
 * sémantique (il rendait l'inverse, donc le défaut était invisible), et la
 * production doit DÉPARTAGER le compte à zéro.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import { SeasonService } from '../SeasonService';
import type { CreditGamePoints } from '../GameCredit';
import { fakeGameDb, seedUser, USER, type FakeGameDb } from './fakeGameDb';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }) },
}));

const IN_SEASON = new Date('2026-12-23T12:00:00Z');

/** Une saison d'AVANT la colonne : la clé `claimedSteps` n'est pas sur la ligne. */
const seasonWithoutTheList = (db: FakeGameDb, stars: number): void => {
  db.gameSeason.rows.push({ id: 'legacy', userId: USER, number: 1, stars, sealOwnedAt: null });
};

const setup = () => {
  const db = fakeGameDb();
  seedUser(db, { engagementScore: 500 });
  const creditPoints = jest.fn<CreditGamePoints>().mockResolvedValue(undefined);
  const grantFreeze = jest.fn<(userId: string) => Promise<void>>().mockResolvedValue(undefined);
  const service = new SeasonService(db.prisma, { creditPoints, grantFreeze });
  return { db, service, creditPoints, grantFreeze };
};

describe('le faux reproduit la négation du connecteur (#23627)', () => {
  it('une négation n’apparie pas une ligne dont la LISTE est absente', async () => {
    const db = fakeGameDb();
    seasonWithoutTheList(db, 8);

    const matched = await db.prisma.gameSeason.updateMany({
      where: { userId: USER, number: 1, NOT: { claimedSteps: { has: 2 } } },
      data: { claimedSteps: { push: 2 } },
    });

    expect(matched.count).toBe(0);
    expect(db.gameSeason.rows[0]!.claimedSteps).toBeUndefined();
  });

  it('une négation apparie la ligne qui PORTE la liste sans l’élément', async () => {
    const db = fakeGameDb();
    db.gameSeason.rows.push({ id: 's', userId: USER, number: 1, stars: 8, claimedSteps: [1], sealOwnedAt: null });

    const matched = await db.prisma.gameSeason.updateMany({
      where: { userId: USER, number: 1, NOT: { claimedSteps: { has: 2 } } },
      data: { claimedSteps: { push: 2 } },
    });

    expect(matched.count).toBe(1);
    expect(db.gameSeason.rows[0]!.claimedSteps).toEqual([1, 2]);
  });

  it('une négation n’apparie pas une ligne dont le SCALAIRE est absent', async () => {
    const db = fakeGameDb();
    seasonWithoutTheList(db, 8);

    const matched = await db.prisma.gameSeason.updateMany({
      where: { userId: USER, number: 1, NOT: { settledAt: null } },
      data: { stars: 9 },
    });

    expect(matched.count).toBe(0);
  });
});

describe('SeasonService.claim sur une saison sans la liste (#23627)', () => {
  it('paie l’étape atteinte et la grave, au lieu de la déclarer déjà réclamée', async () => {
    const { db, service, creditPoints } = setup();
    seasonWithoutTheList(db, 8);

    const result = await service.claim({ userId: USER, step: 2, now: IN_SEASON });

    expect(result).toMatchObject({ status: 'claimed', step: 2, reward: { kind: 'points', amount: 100 } });
    expect(creditPoints).toHaveBeenCalledTimes(1);
    expect(db.gameSeason.rows[0]!.claimedSteps).toEqual([2]);
  });

  it('rejouer la même étape rend already-claimed sans payer de nouveau', async () => {
    const { db, service, creditPoints } = setup();
    seasonWithoutTheList(db, 8);
    await service.claim({ userId: USER, step: 2, now: IN_SEASON });

    const again = await service.claim({ userId: USER, step: 2, now: IN_SEASON });

    expect(again).toMatchObject({ status: 'already-claimed', step: 2 });
    expect(creditPoints).toHaveBeenCalledTimes(1);
    expect(db.gameSeason.rows[0]!.claimedSteps).toEqual([2]);
  });

  it('deux réclamations concurrentes ne paient qu’une récompense et ne gravent l’étape qu’une fois', async () => {
    const { db, service, creditPoints } = setup();
    seasonWithoutTheList(db, 8);

    const [a, b] = await Promise.all([
      service.claim({ userId: USER, step: 2, now: IN_SEASON }),
      service.claim({ userId: USER, step: 2, now: IN_SEASON }),
    ]);

    expect([a.status, b.status].sort()).toEqual(['already-claimed', 'claimed']);
    expect(creditPoints).toHaveBeenCalledTimes(1);
    expect(db.gameSeason.rows[0]!.claimedSteps).toEqual([2]);
  });

  it('deux étapes atteintes se réclament toutes les deux : la reprise n’écrase pas la première', async () => {
    const { db, service } = setup();
    seasonWithoutTheList(db, 20);

    await service.claim({ userId: USER, step: 2, now: IN_SEASON });
    await service.claim({ userId: USER, step: 3, now: IN_SEASON });

    expect(db.gameSeason.rows[0]!.claimedSteps).toEqual([2, 3]);
  });

  it('sans ligne de saison, la réclamation reste refusée — la reprise n’en fabrique pas', async () => {
    const { db, service, creditPoints } = setup();

    await expect(service.claim({ userId: USER, step: 2, now: IN_SEASON })).rejects.toMatchObject({ code: 'SEASON_STEP_LOCKED' });

    expect(creditPoints).not.toHaveBeenCalled();
    expect(db.gameSeason.rows).toHaveLength(0);
  });
});
