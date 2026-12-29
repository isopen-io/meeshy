/**
 * #21110 — les lectures Community / CommunityMember décident sur les DATES
 * (`leftAt` / `deletedAt`), jamais sur `isActive` ; le fil sert toujours un
 * `isActive` DÉRIVÉ de la date (absente ou nulle ⇒ `true`, posée ⇒ `false`).
 *
 * Témoins fail-closed : une ligne à clé ABSENTE (ce que `createMany` sans clé
 * date produit) reste active — en Prisma via `unsetOrNull` (jamais l'égalité
 * nue), en Mongo brut via `{ champ: null }` (qui apparie l'absence). Hors
 * périmètre : `Participant` / `User` / `Conversation.isActive` ne bougent pas.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import {
  activeMembershipOf,
  COMMUNITY_ACTIVE_COUNTS,
  communityDetailInclude,
  communityForViewer,
} from '../../../routes/communities/serialization';
import {
  communityActivity,
  memberDeparture,
  memberReturn,
} from '../../../services/community-activity-pair';
import { activeCommunityIdsOf } from '../../../services/community-memberships';
import { getCommunityCoMemberIds } from '../../../services/posts/communityVisibility';
import { countOnlineMembers } from '../../../services/community-online-count';
import { createMemberRows } from '../../../services/community-member-entry';
import { summarizeRelationCircles } from '../../../services/relations/circlesSummary';

jest.mock('../../../services/relations/relationLinks', () => ({
  listRelationLinks: jest.fn(async () => []),
}));
jest.mock('../../../utils/blocking', () => ({
  getBlockRelatedUserIds: jest.fn(async () => new Set<string>()),
}));

const AT = new Date('2026-11-30T08:00:00.000Z');
const LEFT = new Date('2026-03-01T00:00:00.000Z');
const VIEWER = '507f1f77bcf86cd799439011';
const CREATOR = '507f1f77bcf86cd799439021';

type Json = Record<string, unknown>;

/** Les branches OR d'un `where`, qu'elles soient posées au premier niveau ou sous un `AND`. */
const orBranchesOf = (where: Json): readonly Json[] => {
  const direct = Array.isArray(where.OR) ? (where.OR as Json[]) : [];
  const nested = Array.isArray(where.AND)
    ? (where.AND as Json[]).flatMap((part) => (Array.isArray(part.OR) ? (part.OR as Json[]) : []))
    : [];
  return [...direct, ...nested];
};

const expectUnsetOrNull = (where: Json, field: 'leftAt' | 'deletedAt'): void => {
  expect(JSON.stringify(where)).not.toContain('"isActive"');
  expect(orBranchesOf(where)).toEqual(
    expect.arrayContaining([{ [field]: null }, { [field]: { isSet: false } }]),
  );
  expect(orBranchesOf(where)).toHaveLength(2);
};

const expectDateSet = (where: Json, field: 'leftAt' | 'deletedAt'): void => {
  expect(JSON.stringify(where)).not.toContain('"isActive"');
  const text = JSON.stringify(where);
  expect(text).toContain(`"${field}"`);
  expect(text).toMatch(/"not"\s*:\s*null|"isSet"\s*:\s*true/);
};

const firstArg = (mock: { mock: { calls: unknown[][] } }, index = 0): Json =>
  mock.mock.calls[index]?.[0] as Json;

describe('les prédicats de la sérialisation décident sur les dates (#21110)', () => {
  it('activeMembershipOf apparie la date absente ou nulle, jamais isActive', () => {
    const where = activeMembershipOf(VIEWER) as unknown as Json;
    expect(where.userId).toBe(VIEWER);
    expectUnsetOrNull(where, 'leftAt');
  });

  it('COMMUNITY_ACTIVE_COUNTS compte les membres par leftAt et garde Conversation.isActive', () => {
    expectUnsetOrNull(COMMUNITY_ACTIVE_COUNTS.members.where as unknown as Json, 'leftAt');
    expect(COMMUNITY_ACTIVE_COUNTS.Conversation).toEqual({ where: { isActive: true } });
  });

  it('communityDetailInclude charge la seule adhésion active du lecteur, par la date', () => {
    const include = communityDetailInclude(VIEWER) as unknown as Json;
    const members = include.members as Json;
    expectUnsetOrNull(members.where as Json, 'leftAt');
    const counts = (include._count as Json).select as Json;
    expectUnsetOrNull(counts.members.where as Json, 'leftAt');
    expect(counts.Conversation).toEqual({ where: { isActive: true } });
  });
});

describe('communityForViewer dérive isActive de deletedAt, stocké ou non (#21110)', () => {
  const fixture = (over: Json): Json => ({
    id: 'c-1',
    name: 'C',
    createdBy: CREATOR,
    members: [],
    _count: { members: 0, Conversation: 0 },
    ...over,
  });

  it.each([
    ['absente', {}, true],
    ['nulle', { deletedAt: null }, true],
    ['posée', { deletedAt: LEFT }, false],
  ])('deletedAt %s (%o) ⇒ isActive %s', (_label, over, expected) => {
    const served = communityForViewer(fixture(over) as never, VIEWER) as unknown as Json;
    expect(served.isActive).toBe(expected);
  });

  it('la date gagne sur un isActive stocké contradictoire, dans les deux sens', () => {
    expect((communityForViewer(fixture({ isActive: false }) as never, VIEWER) as unknown as Json).isActive).toBe(true);
    expect((communityForViewer(fixture({ isActive: true, deletedAt: LEFT }) as never, VIEWER) as unknown as Json).isActive).toBe(false);
  });
});

describe('la source unique d’écriture ne pose plus que la date (#21110)', () => {
  it('un départ écrit leftAt seul', () => {
    expect(memberDeparture(AT)).toEqual({ leftAt: AT });
  });

  it('un retour efface leftAt seul', () => {
    expect(memberReturn()).toEqual({ leftAt: null });
  });

  it('une désactivation écrit deletedAt seul, une réactivation l’efface seule', () => {
    expect(communityActivity({ isActive: false, at: AT })).toEqual({ deletedAt: AT });
    expect(communityActivity({ isActive: true, at: AT })).toEqual({ deletedAt: null });
  });
});

describe('les services de lecture filtrent sur les dates (#21110)', () => {
  it('activeCommunityIdsOf lit leftAt, pas isActive', async () => {
    const findMany = jest.fn(async () => [{ communityId: 'c-1' }]);
    const ids = await activeCommunityIdsOf({ communityMember: { findMany } } as never, VIEWER);
    expect(ids).toEqual(['c-1']);
    expectUnsetOrNull(firstArg(findMany).where as Json, 'leftAt');
  });

  it('getCommunityCoMemberIds lit les deux allers-retours sur leftAt', async () => {
    const results: readonly Json[][] = [[{ communityId: 'c-1' }], [{ userId: 'u-2' }]];
    const findMany = jest.fn(async () => results[findMany.mock.calls.length - 1] ?? []);
    const ids = await getCommunityCoMemberIds({ communityMember: { findMany } } as never, VIEWER);
    expect(ids).toEqual(['u-2']);
    expectUnsetOrNull(firstArg(findMany, 0).where as Json, 'leftAt');
    expectUnsetOrNull(firstArg(findMany, 1).where as Json, 'leftAt');
  });

  it('countOnlineMembers lit les adhésions par leftAt (User.isActive reste hors périmètre)', async () => {
    const findMany = jest.fn(async () => []);
    const privacy = { getPreferencesForUsers: jest.fn(async () => new Map()) };
    await countOnlineMembers({
      prisma: { communityMember: { findMany }, user: { findRaw: jest.fn(async () => []) } } as never,
      privacy: privacy as never,
      communityId: 'c-1',
      viewerId: VIEWER,
      now: AT,
    });
    expectUnsetOrNull(firstArg(findMany).where as Json, 'leftAt');
  });

  it('une ligne createMany sans clé date reste active au prédicat de lecture', async () => {
    const createMany = jest.fn(async () => undefined);
    await createMemberRows(
      { communityMember: { createMany, create: jest.fn(async () => undefined) } } as never,
      'c-1',
      [{ userId: 'u-1', role: 'member' }],
    );
    const row = (firstArg(createMany).data as Json[])[0] as Json;
    expect(Object.keys(row)).not.toContain('leftAt');
    expect(Object.keys(row)).not.toContain('isActive');

    // Sémantique Prisma : `OR: [{leftAt: null}, {leftAt: {isSet: false}}]`
    // apparie l'absence ; `isActive: true` exige la clé, donc perd la ligne.
    const where = activeMembershipOf('u-1') as unknown as Json;
    const branchMatches = (branch: Json): boolean =>
      Object.entries(branch).every(([key, value]) => {
        if (value === null) return row[key] === null || row[key] === undefined;
        if (typeof value === 'object' && (value as Json).isSet === false) return row[key] === undefined;
        return row[key] === value;
      });
    expect(orBranchesOf(where).some(branchMatches)).toBe(true);
  });
});

describe('circlesSummary : le $match brut utilise { leftAt: null }, jamais isSet (#21110)', () => {
  it('la communauté du lecteur se lit par deletedAt et les co-membres par leftAt: null', async () => {
    const aggregateRaw = jest.fn(async () => [{ n: 2 }]);
    const prisma = {
      communityMember: { findMany: jest.fn(async () => [{ communityId: 'c-1' }]), aggregateRaw },
      community: { findMany: jest.fn(async () => [{ id: 'c-1' }]) },
      friendRequest: { count: jest.fn(async () => 0) },
    };
    const summary = await summarizeRelationCircles(prisma as never, { viewerId: VIEWER, now: AT });
    expect(summary.counts.COMMUNITY).toBe(2);

    const openWhere = firstArg(prisma.community.findMany as never).where as Json;
    expectUnsetOrNull(openWhere, 'deletedAt');

    const pipeline = firstArg(aggregateRaw).pipeline as Json[];
    const match = pipeline[0] as Json;
    expect(match.$match).toEqual(expect.objectContaining({ leftAt: null }));
    expect(JSON.stringify(match.$match)).not.toContain('isActive');
    expect(JSON.stringify(pipeline)).not.toContain('isSet');
  });
});
