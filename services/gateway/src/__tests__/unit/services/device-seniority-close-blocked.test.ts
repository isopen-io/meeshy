/**
 * #21181 — fermer la session d'un AUTRE appareil (retrait d'un appareil
 * chiffré) obéit à la règle des 72 h : un appareil récent ne ferme pas une
 * session plus ancienne que la sienne.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { closeBlockedUntil } from '../../../services/auth/device-seniority-gate';

const NOW = new Date('2026-11-30T12:00:00Z');
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 60 * 60 * 1000);
const USER = '507f1f77bcf86cd799439011';
const CALLER = '507f1f77bcf86cd7994390c1';
const TARGET = '507f1f77bcf86cd7994390c2';

const sessionsOf = (rows: Array<{ id: string; userId: string; createdAt: Date; isValid?: boolean }>) => ({
  findFirst: async (args: unknown) => {
    const where = (args as { where: { id: string; userId: string; isValid?: boolean } }).where;
    const row = rows.find((r) => r.id === where.id && r.userId === where.userId && (where.isValid === undefined || (r.isValid ?? true) === where.isValid));
    return row ? { id: row.id, createdAt: row.createdAt } : null;
  },
});

describe('closeBlockedUntil — la session d’un autre appareil', () => {
  it('refuse jusqu’aux 72 h de l’appelant quand la cible est plus ancienne', async () => {
    const sessions = sessionsOf([
      { id: CALLER, userId: USER, createdAt: hoursAgo(1) },
      { id: TARGET, userId: USER, createdAt: hoursAgo(400) },
    ]);

    const until = await closeBlockedUntil(sessions, { userId: USER, callerSessionId: CALLER, targetSessionId: TARGET }, NOW);

    expect(until?.toISOString()).toBe(new Date(hoursAgo(1).getTime() + 72 * 60 * 60 * 1000).toISOString());
  });

  it('laisse fermer une session plus récente, et toute session après 72 h', async () => {
    const recentTarget = sessionsOf([
      { id: CALLER, userId: USER, createdAt: hoursAgo(1) },
      { id: TARGET, userId: USER, createdAt: hoursAgo(0.5) },
    ]);
    const seasonedCaller = sessionsOf([
      { id: CALLER, userId: USER, createdAt: hoursAgo(73) },
      { id: TARGET, userId: USER, createdAt: hoursAgo(400) },
    ]);

    expect(await closeBlockedUntil(recentTarget, { userId: USER, callerSessionId: CALLER, targetSessionId: TARGET }, NOW)).toBeNull();
    expect(await closeBlockedUntil(seasonedCaller, { userId: USER, callerSessionId: CALLER, targetSessionId: TARGET }, NOW)).toBeNull();
  });

  it('refuse (fail-closed) quand la session qui appelle est introuvable', async () => {
    const sessions = sessionsOf([{ id: TARGET, userId: USER, createdAt: hoursAgo(400) }]);

    const until = await closeBlockedUntil(sessions, { userId: USER, callerSessionId: CALLER, targetSessionId: TARGET }, NOW);

    expect(until).not.toBeNull();
  });

  it('ne bloque rien quand la cible est la session qui appelle', async () => {
    const sessions = sessionsOf([{ id: CALLER, userId: USER, createdAt: hoursAgo(1) }]);

    expect(await closeBlockedUntil(sessions, { userId: USER, callerSessionId: CALLER, targetSessionId: CALLER }, NOW)).toBeNull();
  });
});
