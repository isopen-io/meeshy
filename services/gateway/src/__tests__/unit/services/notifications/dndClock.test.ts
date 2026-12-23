/**
 * #26131 — la fenêtre « Ne pas déranger » suit l'heure que l'appareil rapporte, jusqu'à la porte des push.
 *
 * @jest-environment node
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';

import { isInDndNow } from '../../../../services/notifications/dndClock';
import { applyUserPreferences } from '../../../../services/push-delivery-preferences';

const USER = '507f1f77bcf86cd799439011';
/** Réglée à Paris en hiver ; la personne est maintenant à Tokyo, où il est 23 h. */
const NIGHT = { dndEnabled: true, dndStartTime: '22:00', dndEndTime: '08:00', dndDays: [], dndUtcOffsetMinutes: 60 };
const NOW = new Date('2026-07-20T14:00:00.000Z');

const db = (deviceTimeZone: string | null) => {
  const findUser = jest.fn(async () => ({ deviceTimeZone }));
  const prisma = {
    user: { findUnique: findUser },
    userPreferences: { findUnique: async () => ({ notification: NIGHT }) },
  } as unknown as PrismaClient;
  return { prisma, findUser };
};

describe('isInDndNow', () => {
  it('juge dans le fuseau de l’appareil', async () => {
    expect(await isInDndNow(db('Asia/Tokyo').prisma, USER, NIGHT, NOW)).toBe(true);
    expect(await isInDndNow(db('Europe/Paris').prisma, USER, NIGHT, NOW)).toBe(false);
  });

  it('garde le décalage écrit tant qu’aucun appareil n’a rapporté de fuseau, ou si la lecture échoue', async () => {
    const illisible = db(null);
    illisible.findUser.mockRejectedValue(new Error('mongo'));
    const night = new Date('2026-07-20T22:00:00.000Z');
    expect(await isInDndNow(db(null).prisma, USER, NIGHT, night)).toBe(true);
    expect(await isInDndNow(illisible.prisma, USER, NIGHT, night)).toBe(true);
    expect(await isInDndNow(db(null).prisma, USER, NIGHT, NOW)).toBe(false);
  });

  it('ne lit rien quand la fenêtre est désactivée', async () => {
    const { prisma, findUser } = db('Asia/Tokyo');
    expect(await isInDndNow(prisma, USER, { ...NIGHT, dndEnabled: false }, NOW)).toBe(false);
    expect(findUser).not.toHaveBeenCalled();
  });
});

describe('applyUserPreferences', () => {
  beforeEach(() => { jest.useFakeTimers({ now: NOW }); });
  afterEach(() => { jest.useRealTimers(); });

  it('retient un push quand il est 23 h là où se trouve la personne, pas là où elle a réglé la fenêtre', async () => {
    const options = { userId: USER, payload: { title: 'Awa', body: 'Bonjour' } };
    expect(await applyUserPreferences(db('Asia/Tokyo').prisma, options)).toBeNull();
    expect(await applyUserPreferences(db('Europe/Paris').prisma, options)).toMatchObject({ body: 'Bonjour' });
  });
});
