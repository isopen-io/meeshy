/**
 * Unit tests for ReferralCodeService.ensureReferralCode.
 * Covers: lazy generation, idempotency, collision retry, unknown user.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';

import { ensureReferralCode, REFERRAL_CODE_PREFIX } from '../../../services/ReferralCodeService';
import { matchesMongoWhere } from '../../helpers/mongo-where';

function makePrisma(overrides: {
  user?: { id: string; referralCode?: string | null } | null;
  takenCodes?: Set<string>;
}) {
  const { user = null, takenCodes = new Set<string>() } = overrides;
  let stored = user;
  const invitations = new Map<string, { createdBy: string }>();

  return {
    affiliateToken: {
      findUnique: jest.fn(async (args: any) => invitations.get(args.where.token) ?? null),
      create: jest.fn(async (args: any) => {
        if (invitations.has(args.data.token)) throw Object.assign(new Error('unique'), { code: 'P2002' });
        const row = { createdBy: args.data.createdBy };
        invitations.set(args.data.token, row);
        return row;
      }),
    },
    user: {
      findUnique: jest.fn(async (args: any) => {
        if (args.where.id) {
          return stored && stored.id === args.where.id ? { ...stored } : null;
        }
        if (args.where.referralCode) {
          return takenCodes.has(args.where.referralCode) ? { id: 'someone-else' } : null;
        }
        return null;
      }),
      updateMany: jest.fn(async (args: any) => {
        if (!stored || !matchesMongoWhere(stored, args.where)) return { count: 0 };
        stored = { ...stored, ...args.data };
        return { count: 1 };
      }),
    },
  };
}

describe('ensureReferralCode', () => {
  it('génère un code préfixé quand le compte n’en a pas encore', async () => {
    const prisma = makePrisma({ user: { id: 'u1', referralCode: null } });

    const code = await ensureReferralCode(prisma, 'u1');

    expect(code.startsWith(REFERRAL_CODE_PREFIX)).toBe(true);
    expect(prisma.user.updateMany).toHaveBeenCalledTimes(1);
  });

  it('est idempotent — un second appel rend le MÊME code, sans écrire', async () => {
    const prisma = makePrisma({ user: { id: 'u1', referralCode: null } });

    const first = await ensureReferralCode(prisma, 'u1');
    const second = await ensureReferralCode(prisma, 'u1');

    expect(second).toBe(first);
    expect(prisma.user.updateMany).toHaveBeenCalledTimes(1);
  });

  it('rend directement le code déjà enregistré, sans jamais générer', async () => {
    const prisma = makePrisma({ user: { id: 'u1', referralCode: 'ref_existant' } });

    const code = await ensureReferralCode(prisma, 'u1');

    expect(code).toBe('ref_existant');
    expect(prisma.user.updateMany).not.toHaveBeenCalled();
  });

  it.each([
    ['un compte ancien, sans la clé', { id: 'u1' }],
    ['un compte dont le code est nul', { id: 'u1', referralCode: null }],
  ])('deux premières lectures simultanées rendent le même code, celui qui est enregistré (%s)', async (_label, user) => {
    const prisma = makePrisma({ user });

    const [phone, tablet] = await Promise.all([ensureReferralCode(prisma, 'u1'), ensureReferralCode(prisma, 'u1')]);

    expect(tablet).toBe(phone);
    expect(await prisma.user.findUnique({ where: { id: 'u1' } })).toEqual({ id: 'u1', referralCode: phone });
  });

  it('une première lecture restée en route n’écrase pas le code déjà rendu', async () => {
    const prisma = makePrisma({ user: { id: 'u1', referralCode: null } });
    const read = prisma.user.findUnique.getMockImplementation()!;
    let resume = () => {};
    const heldBack = new Promise<void>((resolve) => { resume = resolve; });
    prisma.user.findUnique.mockImplementationOnce(async (args) => {
      const withoutCode = await read(args);
      await heldBack;
      return withoutCode;
    });

    const tablet = ensureReferralCode(prisma, 'u1');
    const phone = await ensureReferralCode(prisma, 'u1');
    resume();

    expect(await tablet).toBe(phone);
    expect(await prisma.user.findUnique({ where: { id: 'u1' } })).toEqual({ id: 'u1', referralCode: phone });
  });

  it('réessaie sous collision jusqu’à trouver un code libre', async () => {
    const prisma = makePrisma({
      user: { id: 'u1', referralCode: null },
      takenCodes: new Set(['placeholder']),
    });
    // Force une collision sur la PREMIÈRE tentative, quelle que soit sa valeur.
    let calls = 0;
    const readById = prisma.user.findUnique.getMockImplementation()!;
    prisma.user.findUnique.mockImplementation(async (args: any) => {
      if (args.where.referralCode) {
        calls += 1;
        return calls === 1 ? { id: 'someone-else' } : null;
      }
      return readById(args);
    });

    const code = await ensureReferralCode(prisma, 'u1');

    expect(code.startsWith(REFERRAL_CODE_PREFIX)).toBe(true);
    expect(calls).toBeGreaterThanOrEqual(2);
  });

  it('un code dont l’invitation appartient à un autre compte ne se rend pas', async () => {
    const prisma = makePrisma({ user: { id: 'u1', referralCode: 'ref_existant' } });
    await prisma.affiliateToken.create({ data: { token: 'ref_existant', createdBy: 'someone-else' } });

    await expect(ensureReferralCode(prisma, 'u1')).rejects.toThrow(/another account/i);
  });

  it('une panne à l’ouverture de l’invitation ne rend pas un code qui n’invite pas', async () => {
    const prisma = makePrisma({ user: { id: 'u1', referralCode: 'ref_existant' } });
    prisma.affiliateToken.create.mockRejectedValueOnce(new Error('base injoignable'));

    await expect(ensureReferralCode(prisma, 'u1')).rejects.toThrow('base injoignable');
  });

  it('lève pour un compte inconnu', async () => {
    const prisma = makePrisma({ user: null });

    await expect(ensureReferralCode(prisma, 'ghost')).rejects.toThrow(/unknown user/i);
  });
});
