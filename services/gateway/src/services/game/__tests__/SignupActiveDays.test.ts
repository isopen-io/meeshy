/**
 * Les jours d'activité des trente premiers jours (#20620, #17363) : un entier par jour actif depuis l'inscription,
 * écrit une fois par jour et par compte, borné au trentième jour, effacé quand le compte sort de la fenêtre de mesure.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { SIGNUP_ACTIVE_DAYS_LAST_OFFSET, SIGNUP_ACTIVE_DAYS_RETENTION_DAYS } from '@meeshy/shared/types/game-baseline';
import { matchesMongoWhere, type MongoDocument } from '../../../__tests__/helpers/mongo-where';
import { SignupActiveDaysRecorder, signupDayOffset } from '../SignupActiveDays';
import { cleanupExpiredData } from '../../cleanupExpiredData';

jest.mock('../../../utils/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

const DAY = 24 * 60 * 60 * 1000;
const signedUp = new Date('2026-11-01T10:00:00Z');
const later = (days: number, hours = 0): Date => new Date(signedUp.getTime() + days * DAY + hours * 60 * 60 * 1000);

const recorderWith = () => {
  const updateMany = jest.fn<any>().mockResolvedValue({ count: 1 });
  const prisma = { user: { updateMany } } as unknown as PrismaClient;
  return { recorder: new SignupActiveDaysRecorder(prisma), updateMany };
};

describe('signupDayOffset', () => {
  it('compte les jours pleins écoulés depuis l’inscription, le jour de l’inscription valant zéro', () => {
    expect(signupDayOffset(signedUp, later(0, 3))).toBe(0);
    expect(signupDayOffset(signedUp, later(1))).toBe(1);
    expect(signupDayOffset(signedUp, later(7, 23))).toBe(7);
    expect(signupDayOffset(signedUp, later(SIGNUP_ACTIVE_DAYS_LAST_OFFSET, 23))).toBe(SIGNUP_ACTIVE_DAYS_LAST_OFFSET);
  });

  it('ne rend rien au-delà du trentième jour, avant l’inscription ou sur une date illisible', () => {
    expect(signupDayOffset(signedUp, later(SIGNUP_ACTIVE_DAYS_LAST_OFFSET + 1))).toBeNull();
    expect(signupDayOffset(signedUp, later(0, -1))).toBeNull();
    expect(signupDayOffset(new Date(Number.NaN), later(1))).toBeNull();
  });
});

describe('SignupActiveDaysRecorder.observe', () => {
  it('garde le jour d’activité au premier passage du jour', async () => {
    const { recorder, updateMany } = recorderWith();

    await recorder.observe('user-1', { createdAt: signedUp, signupActiveDays: [0] }, later(7, 2));

    expect(updateMany).toHaveBeenCalledWith({ where: { id: 'user-1' }, data: { signupActiveDays: { push: 7 } } });
  });

  it('n’écrit rien quand le jour est déjà gardé', async () => {
    const { recorder, updateMany } = recorderWith();

    await recorder.observe('user-1', { createdAt: signedUp, signupActiveDays: [0, 1] }, later(1, 5));

    expect(updateMany).not.toHaveBeenCalled();
  });

  it('garde le jour de l’inscription d’un compte qui n’a encore rien', async () => {
    const { recorder, updateMany } = recorderWith();

    await recorder.observe('user-1', { createdAt: signedUp, signupActiveDays: null }, later(0, 1));

    expect(updateMany).toHaveBeenCalledWith({ where: { id: 'user-1' }, data: { signupActiveDays: { push: 0 } } });
  });

  it('n’écrit plus rien passé le trentième jour, ni sans date d’inscription', async () => {
    const { recorder, updateMany } = recorderWith();

    await recorder.observe('user-1', { createdAt: signedUp, signupActiveDays: [] }, later(SIGNUP_ACTIVE_DAYS_LAST_OFFSET + 1));
    await recorder.observe('user-1', {}, later(1));
    await recorder.observe('user-1', undefined, later(1));

    expect(updateMany).not.toHaveBeenCalled();
  });

  it('n’écrit rien pour un compte opposé à l’analyse d’usage', async () => {
    const { recorder, updateMany } = recorderWith();

    await recorder.observe('user-1', { createdAt: signedUp, signupActiveDays: [0], analyticsConsentWithdrawnAt: later(1) }, later(2));

    expect(updateMany).not.toHaveBeenCalled();
  });

  it('ne lève jamais : un échec d’écriture ne gêne pas la présence', async () => {
    const { recorder, updateMany } = recorderWith();
    updateMany.mockRejectedValueOnce(new Error('mongo down'));

    await expect(recorder.observe('user-1', { createdAt: signedUp, signupActiveDays: [] }, later(2))).resolves.toBeUndefined();
  });
});

/**
 * LA PURGE SE GARDE SUR SON EFFET, PLUS SUR SA CLAUSE (#23626).
 *
 * Le témoin d'avant comparait la clause REÇUE à sa propre copie — donc il
 * passait aussi bien avec une clause juste qu'avec une clause qui JETTE, et
 * c'est ce qui est arrivé : `{ signupActiveDays: { isEmpty: false } }` devient
 * un `$size` sous un `$expr`, et `$size` refuse un champ absent. Or
 * `signupActiveDays` est un `Int[]` sans `@default([])`, le schéma écrit que
 * son absence est normale (« compte inscrit avant la mesure »), et la purge ne
 * vise QUE les comptes les plus anciens. Le nettoyage journalier levait à
 * chaque passage, témoin vert.
 *
 * Le magasin ci-dessous passe par le double partagé `helpers/mongo-where.ts`,
 * qui porte les sémantiques mesurées contre `mongo:8` — clé absente ≠ clé
 * nulle, toute négation exige la clé présente, et `isEmpty` sur une liste
 * absente REFUSE la lecture (#22268). C'est ce qui rend ces témoins capables
 * de tomber.
 */
const purgeStore = (rows: readonly MongoDocument[]) => {
  const store = rows.map((row) => ({ ...row }));
  const updateMany = jest.fn<any>(async (args: { where: MongoDocument; data: { signupActiveDays: { set: number[] } } }) => {
    const hit = store.filter((row) => matchesMongoWhere(row, args.where));
    hit.forEach((row) => {
      row.signupActiveDays = [...args.data.signupActiveDays.set];
    });
    return { count: hit.length };
  });
  const recorder = new SignupActiveDaysRecorder({ user: { updateMany } } as unknown as PrismaClient);
  return { recorder, store };
};

const NOW = new Date('2026-11-27T02:00:00Z');
const beyondWindow = new Date(NOW.getTime() - (SIGNUP_ACTIVE_DAYS_RETENTION_DAYS + 1) * DAY);
const insideWindow = new Date(NOW.getTime() - 2 * DAY);

describe('SignupActiveDaysRecorder.purgeExpired', () => {
  it('ne lève pas sur un compte antérieur à la mesure, dont la ligne ne porte pas la clé', async () => {
    const { recorder, store } = purgeStore([{ id: 'ancien-sans-cle', createdAt: beyondWindow }]);

    await expect(recorder.purgeExpired(NOW)).resolves.toBe(0);
    expect(store[0]).not.toHaveProperty('signupActiveDays');
  });

  it('efface les jours des comptes sortis de la fenêtre de mesure, et d’eux seuls', async () => {
    const { recorder, store } = purgeStore([
      { id: 'ancien-sans-cle', createdAt: beyondWindow },
      { id: 'ancien-vide', createdAt: beyondWindow, signupActiveDays: [] },
      { id: 'ancien-garni', createdAt: beyondWindow, signupActiveDays: [0, 3] },
      { id: 'recent-garni', createdAt: insideWindow, signupActiveDays: [1] },
    ]);

    await expect(recorder.purgeExpired(NOW)).resolves.toBe(1);
    expect(store.map((row) => row.signupActiveDays)).toEqual([undefined, [], [], [1]]);
  });

  it('garde les jours tant que la plus ancienne semaine mesurée peut encore les lire', () => {
    expect(SIGNUP_ACTIVE_DAYS_RETENTION_DAYS).toBeGreaterThanOrEqual(13 * 7 + 7);
  });
});

describe('le balayage des données expirées du nettoyage journalier', () => {
  const sweepWith = (updateMany: jest.Mock<any>) => {
    const empty = { deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }), updateMany: jest.fn<any>().mockResolvedValue({ count: 0 }), findMany: jest.fn<any>().mockResolvedValue([]) };
    return { participant: empty, conversationShareLink: empty, user: { updateMany } } as unknown as PrismaClient;
  };

  it('vide les jours d’activité des comptes sortis de la fenêtre', async () => {
    const updateMany = jest.fn<any>().mockResolvedValue({ count: 2 });

    await cleanupExpiredData(sweepWith(updateMany));

    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { signupActiveDays: { set: [] } } }));
  });

  it('un échec du vidage ne fait pas échouer le balayage', async () => {
    const updateMany = jest.fn<any>().mockRejectedValue(new Error('mongo down'));

    await expect(cleanupExpiredData(sweepWith(updateMany))).resolves.toBeUndefined();
  });
});
