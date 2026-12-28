/**
 * Les règles du verrou de connexion, jouées sur le double ET sur un MongoDB réel.
 */
import { describe, it, expect } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import {
  LOGIN_ATTEMPTS_CEILING,
  LOGIN_LOCK_DURATION_MS,
  LOGIN_LOCK_REASON,
  MAX_FAILED_LOGIN_ATTEMPTS,
  clearFailedLoginAttempts,
  recordFailedLoginAttempt,
  releaseLoginAttempt,
  reserveLoginAttempt,
} from '../../services/LoginAttemptService';

export type LockRow = { readonly failedLoginAttempts: number; readonly lockedUntil: Date | null; readonly lockedReason: string | null };
export type LoginAttemptAccount = {
  readonly prisma: Pick<PrismaClient, '$runCommandRaw' | 'user'>;
  readonly id: string;
  readonly row: () => Promise<LockRow>;
};
/** Un compte neuf, avec EXACTEMENT ces colonnes de verrou : une clé absente reste absente. */
export type SeedAccount = (columns: Partial<Record<keyof LockRow, unknown>>) => Promise<LoginAttemptAccount>;

const NOW = new Date('2026-12-25T12:00:00.000Z');
const later = (ms: number) => new Date(NOW.getTime() + ms);
const LOCK_END = later(LOGIN_LOCK_DURATION_MS);
const ABUSE = 'PASSWORD_RESET_ABUSE';

const reserve = async (account: LoginAttemptAccount, now = NOW) => reserveLoginAttempt(account.prisma, account.id, now);

/** Des essais FAUX, l'un après l'autre : le rang de chacun, `null` quand il n'a pas été accordé. */
const fail = async (account: LoginAttemptAccount, times: number, now = NOW) => {
  const ranks: Array<number | null> = [];
  for (let n = 0; n < times; n += 1) {
    const attempt = await reserve(account, now);
    if (attempt) await recordFailedLoginAttempt(account.prisma, account.id, attempt, now);
    ranks.push(attempt?.attempts ?? null);
  }
  return ranks;
};
const locked = (failedLoginAttempts: number): LockRow => ({ failedLoginAttempts, lockedUntil: LOCK_END, lockedReason: LOGIN_LOCK_REASON });

export function loginAttemptCases(seed: SeedAccount): void {
  describe('un essai faux se compte', () => {
    it.each([
      ['à zéro', { failedLoginAttempts: 0, lockedUntil: null, lockedReason: null }],
      ['nulles', { failedLoginAttempts: null, lockedUntil: null, lockedReason: null }],
      ['absentes', {}],
    ])('colonnes %s : le compte se ferme EXACTEMENT au seuil, et pas avant', async (_label, columns) => {
      const account = await seed(columns);

      expect(await fail(account, MAX_FAILED_LOGIN_ATTEMPTS - 1)).toEqual([1, 2, 3, 4]);
      expect(await account.row()).toEqual({ failedLoginAttempts: 4, lockedUntil: null, lockedReason: null });

      const fifth = (await reserve(account))!;
      expect(fifth).toEqual({ attempts: 5, lockedUntil: null });
      expect(await recordFailedLoginAttempt(account.prisma, account.id, fifth, NOW)).toEqual(LOCK_END);
      expect(await account.row()).toEqual(locked(MAX_FAILED_LOGIN_ATTEMPTS));
    });

    it('un échec de plus ne repousse jamais la fin du verrou', async () => {
      const account = await seed({});
      await fail(account, MAX_FAILED_LOGIN_ATTEMPTS);

      expect(await fail(account, 1, later(14 * 60_000))).toEqual([6]);
      expect(await account.row()).toEqual(locked(MAX_FAILED_LOGIN_ATTEMPTS + 1));
    });

    it('au plafond, plus aucun essai n’est accordé, et rien ne s’écrit', async () => {
      const account = await seed({});

      expect(await fail(account, LOGIN_ATTEMPTS_CEILING + 2)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, null, null]);
      expect(await account.row()).toEqual(locked(LOGIN_ATTEMPTS_CEILING));
    });

    it('trente essais ensemble : dix rangs distincts, vingt refus, un seul verrou', async () => {
      const account = await seed({});

      const attempts = await Promise.all(Array.from({ length: 30 }, () => reserve(account)));
      const granted = attempts.flatMap((attempt) => (attempt ? [attempt.attempts] : []));

      expect([...granted].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
      expect(await account.row()).toEqual(locked(LOGIN_ATTEMPTS_CEILING));
    });

    it.each([MAX_FAILED_LOGIN_ATTEMPTS, LOGIN_ATTEMPTS_CEILING])('un verrou expiré après %i essais les rend tous', async (failedLoginAttempts) => {
      const account = await seed({ failedLoginAttempts, lockedUntil: later(-1000), lockedReason: LOGIN_LOCK_REASON });

      expect(await fail(account, 1)).toEqual([1]);
      expect(await account.row()).toEqual({ failedLoginAttempts: 1, lockedUntil: null, lockedReason: null });
    });

    it('un compteur laissé haut sans verrou reçoit un verrou, qui a une fin', async () => {
      const account = await seed({ failedLoginAttempts: 29, lockedUntil: null, lockedReason: null });

      expect(await reserve(account)).toEqual({ attempts: LOGIN_ATTEMPTS_CEILING, lockedUntil: LOCK_END });
      expect(await reserve(account, LOCK_END)).toEqual({ attempts: 1, lockedUntil: null });
    });

    it('un verrou d’une autre origine garde sa fin et sa raison', async () => {
      const end = later(24 * 60 * 60_000);
      const account = await seed({ failedLoginAttempts: 4, lockedUntil: end, lockedReason: ABUSE });

      expect(await fail(account, 2)).toEqual([5, 6]);
      expect(await account.row()).toEqual({ failedLoginAttempts: 6, lockedUntil: end, lockedReason: ABUSE });
    });

    it('un compte disparu refuse l’essai', async () => {
      const account = await seed({});

      expect(await reserveLoginAttempt(account.prisma, 'f'.repeat(24), NOW)).toBeNull();
    });
  });

  describe('un essai juste se rend', () => {
    it('après quatre échecs, le compte reste ouvert et les échecs restent comptés', async () => {
      const account = await seed({});
      await fail(account, MAX_FAILED_LOGIN_ATTEMPTS - 1);
      await reserve(account);

      expect(await releaseLoginAttempt(account.prisma, account.id, NOW)).toEqual({ attempts: 4, lockedUntil: null });
    });

    it('après cinq, il laisse le verrou entier', async () => {
      const account = await seed({});
      await fail(account, MAX_FAILED_LOGIN_ATTEMPTS);
      await reserve(account);

      expect(await releaseLoginAttempt(account.prisma, account.id, NOW)).toEqual({ attempts: 5, lockedUntil: LOCK_END });
      expect(await account.row()).toEqual(locked(MAX_FAILED_LOGIN_ATTEMPTS));
    });

    it('neuf essais justes ensemble ne ferment rien', async () => {
      const account = await seed({});
      await Promise.all(Array.from({ length: 9 }, () => reserve(account)));

      const states = await Promise.all(Array.from({ length: 9 }, () => releaseLoginAttempt(account.prisma, account.id, NOW)));

      expect(states.every(({ lockedUntil }) => lockedUntil === null)).toBe(true);
      expect(await account.row()).toEqual({ failedLoginAttempts: 0, lockedUntil: null, lockedReason: null });
    });

    it('le verrou posé par dix essais en vol tombe quand ils se rendent', async () => {
      const account = await seed({});
      await Promise.all(Array.from({ length: 10 }, () => reserve(account)));
      for (let n = 0; n < 6; n += 1) await releaseLoginAttempt(account.prisma, account.id, NOW);

      expect(await account.row()).toEqual({ failedLoginAttempts: 4, lockedUntil: null, lockedReason: null });
    });

    it.each([['à zéro', { failedLoginAttempts: 0 }], ['absent', {}]])('un compteur %s ne descend jamais sous zéro', async (_label, columns) => {
      const account = await seed(columns);

      expect(await releaseLoginAttempt(account.prisma, account.id, NOW)).toEqual({ attempts: 0, lockedUntil: null });
      expect((await account.row()).failedLoginAttempts).toBe(0);
    });

    it('il ne lève pas un verrou d’une autre origine', async () => {
      const end = later(24 * 60 * 60_000);
      const account = await seed({ failedLoginAttempts: 1, lockedUntil: end, lockedReason: ABUSE });

      expect(await releaseLoginAttempt(account.prisma, account.id, NOW)).toEqual({ attempts: 0, lockedUntil: end });
      expect(await account.row()).toEqual({ failedLoginAttempts: 0, lockedUntil: end, lockedReason: ABUSE });
    });
  });

  it('une réussite efface l’ardoise : le compteur, la date et la raison', async () => {
    const account = await seed(locked(7));

    await clearFailedLoginAttempts(account.prisma, account.id);

    expect(await account.row()).toEqual({ failedLoginAttempts: 0, lockedUntil: null, lockedReason: null });
  });
}
