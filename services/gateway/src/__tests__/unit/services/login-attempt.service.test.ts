/**
 * Un essai d'authentification se RÉSERVE avant la comparaison, et le seuil ferme le compte (#4138).
 *
 * Les règles vivent dans `login-attempt-cases.ts`, jouées ici sur le double et
 * dans `login-attempt-mongod.test.ts` sur un MongoDB réel.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import { isAccountLocked, lockIsVisibleTo, reserveLoginAttempt } from '../../../services/LoginAttemptService';
import { loginAttemptCases, type LoginAttemptAccount, type SeedAccount } from '../../helpers/login-attempt-cases';
import { runLoginAttemptCommand } from '../../helpers/login-attempt-store';

const USER = '507f1f77bcf86cd799439011';

const seed: SeedAccount = async (columns) => {
  const row: Record<string, unknown> = { id: USER, ...columns };
  const prisma = {
    $runCommandRaw: async (command: unknown) => runLoginAttemptCommand(row, command),
    user: { update: async ({ data }: { data: Record<string, unknown> }) => Object.assign(row, data) },
  } as unknown as LoginAttemptAccount['prisma'];
  return { prisma, id: USER, row: async () => ({ failedLoginAttempts: row.failedLoginAttempts, lockedUntil: row.lockedUntil ?? null, lockedReason: row.lockedReason ?? null }) as never };
};

describe('isAccountLocked — un verrou EXPIRÉ n’est pas un verrou', () => {
  const maintenant = new Date('2026-08-28T12:00:00Z');

  it('dit non quand aucune date n’est posée', () => {
    expect(isAccountLocked(null, maintenant)).toBe(false);
    expect(isAccountLocked(undefined, maintenant)).toBe(false);
  });

  it('dit oui tant que la date est devant', () => {
    expect(isAccountLocked(new Date('2026-08-28T12:00:01Z'), maintenant)).toBe(true);
  });

  it('dit non dès que la date est passée, sans attendre le job de déverrouillage', () => {
    expect(isAccountLocked(new Date('2026-08-28T11:59:59Z'), maintenant)).toBe(false);
    expect(isAccountLocked(maintenant, maintenant)).toBe(false);
  });
});

describe('le verrou de connexion', () => {
  loginAttemptCases(seed);

  it('une réponse illisible de la base refuse de deviner le rang', async () => {
    const prisma = { $runCommandRaw: jest.fn(async () => ({ ok: 1, value: { lockedUntil: null } })) } as unknown as LoginAttemptAccount['prisma'];

    // Supposer 0 ne verrouillerait plus jamais ; supposer le seuil verrouillerait tout le monde.
    await expect(reserveLoginAttempt(prisma, USER)).rejects.toThrow('failedLoginAttempts');
  });
});

describe('lockIsVisibleTo — le verrou ne fabrique pas d’oracle d’existence', () => {
  it('se tait devant qui présente un mauvais mot de passe', () => {
    expect(lockIsVisibleTo(false)).toBe(false);
  });

  it('se dit à qui a prouvé qu’il est le propriétaire du compte', () => {
    expect(lockIsVisibleTo(true)).toBe(true);
  });
});
