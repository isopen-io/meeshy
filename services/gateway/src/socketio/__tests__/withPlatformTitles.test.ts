/**
 * Le rôle de PLATEFORME des membres d'un éventail d'effectif se lit dans la courte
 * liste de l'équipe, jamais compte par compte (#26473).
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { GlobalUserRole } from '@meeshy/shared/types/role-types';
import { MEMBER_COUNT_DISPLAY_CAP, canViewExactMemberCount } from '@meeshy/shared/utils/member-visibility';
import { findManyIn } from '../../__tests__/helpers/mongo-where';
import { withPlatformTitles } from '../withPlatformTitles';

const ACCOUNTS = [
  { id: 'u-0', role: 'USER' },
  { id: 'u-1', role: 'MODERATOR' },
  { id: 'u-2', role: 'ADMIN' },
  { id: 'u-3', role: 'BIGBOSS' },
  { id: 'u-4', role: 'AUDIT' },
  { id: 'u-5', role: 'ANALYST' },
  { id: 'ailleurs', role: 'ADMIN' },
];

const member = (index: number, userId: string | null = `u-${index}`) => ({ id: `p-${index}`, userId, role: 'member' });
const membersOf = (size: number) => Array.from({ length: size }, (_, index) => member(index));
const prismaWith = (accounts: ReadonlyArray<{ readonly id: string; readonly role: string }> = ACCOUNTS) => {
  const user = findManyIn(accounts);
  return { prisma: { user } as never, calls: user.calls };
};

describe('withPlatformTitles', () => {
  it('rend chaque membre, dans son ordre, avec le rôle de ceux que la plateforme privilégie', async () => {
    const { prisma } = prismaWith();
    const members = [...membersOf(MEMBER_COUNT_DISPLAY_CAP), member(900, null)];

    const audience = await withPlatformTitles(prisma, members);

    expect(audience.map(({ id, userId, role }) => ({ id, userId, role }))).toEqual(members);
    expect(audience.filter((target) => canViewExactMemberCount({ platformRole: target.user?.role, conversationRole: target.role })).map((target) => target.userId))
      .toEqual(['u-1', 'u-2', 'u-3']);
  });

  it('lit l’équipe, jamais les comptes des membres un par un', async () => {
    const { prisma, calls } = prismaWith();

    await withPlatformTitles(prisma, membersOf(5_000));

    expect(calls).toHaveLength(1);
    expect(JSON.stringify(calls)).not.toContain('u-1');
  });

  // L'arrivée ajoute l'arrivant au compte : à 199 lignes, l'effectif servi est 200, et l'entier se distingue du plafonné.
  it.each([
    [MEMBER_COUNT_DISPLAY_CAP - 1, 0],
    [MEMBER_COUNT_DISPLAY_CAP, 1],
  ])('à %i membres, lit l’équipe %i fois : sous le plafond tout le monde lit le même effectif', async (size, reads) => {
    const { prisma, calls } = prismaWith();

    const audience = await withPlatformTitles(prisma, membersOf(size));

    expect(audience).toHaveLength(size);
    expect(calls).toHaveLength(reads);
  });

  it('n’oublie aucun rôle qui ouvre l’effectif entier', async () => {
    const accounts = Object.values(GlobalUserRole).map((role) => ({ id: `u-${role}`, role }));
    const { prisma } = prismaWith(accounts);
    const members = [...accounts.map(({ id }, index) => member(index, id)), ...membersOf(MEMBER_COUNT_DISPLAY_CAP)];

    const audience = await withPlatformTitles(prisma, members);

    const entitled = accounts.filter(({ role }) => canViewExactMemberCount({ platformRole: role })).map(({ id }) => id);
    expect(entitled.length).toBeGreaterThan(0);
    expect(audience.filter((target) => target.user).map((target) => target.userId)).toEqual(entitled);
  });
});
