/**
 * #16696 — **l’admission concurrente d’une même paire ne crée jamais une seconde ligne.**
 *
 * Deux entrées simultanées passent toutes deux la lecture « aucune ligne »,
 * puis le second `create` se heurte à l’index unique `(communityId, userId)`
 * (P2002). La perdante relit la paire : ligne active gagnante → `admitted: false`,
 * sans réécrire ni annoncer (son rang ne se rétrograde pas) ; ligne inactive →
 * réactivation sur son `id`. Toute autre erreur remonte inchangée.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, afterEach } from '@jest/globals';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: jest.fn(() => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() })),
  },
}));

jest.mock('../../../../services/community-member-broadcast', () => {
  const actual = jest.requireActual('../../../../services/community-member-broadcast') as Record<string, unknown>;
  return { ...actual, scheduleCommunityMemberBroadcastFrom: jest.fn() };
});

jest.mock('../../../../services/community-join-request-broadcast', () => {
  const actual = jest.requireActual('../../../../services/community-join-request-broadcast') as Record<string, unknown>;
  return { ...actual, scheduleCommunityJoinRequestedFrom: jest.fn() };
});

jest.mock('../../../../services/achievements/CerclesAchievements', () => ({
  CerclesAchievements: jest.fn().mockImplementation(() => ({ recordEvent: jest.fn().mockResolvedValue(undefined) })),
}));

import { admitCommunityMember } from '../../../../routes/communities/admission';
import { departedMembers } from '../../../../services/community-activity-reads';
import { scheduleCommunityMemberBroadcastFrom } from '../../../../services/community-member-broadcast';

const COMMUNITY_ID = 'comm-1';
const USER_ID = 'user-1';
const CREATOR_ID = 'creator-1';

const p2002 = () => Object.assign(new Error('Unique constraint failed on the fields: (`communityId`, `userId`)'), { code: 'P2002' });

const winner = (overrides: Record<string, unknown> = {}) => ({
  id: 'cm-winner',
  communityId: COMMUNITY_ID,
  userId: USER_ID,
  role: 'admin',
  isActive: true,
  leftAt: null,
  joinedAt: new Date('2026-01-01T00:00:00Z'),
  user: { id: USER_ID, username: 'u', displayName: 'U', avatar: null, isOnline: true, deactivatedAt: null },
  ...overrides,
});

function makeFastify(prisma: Record<string, unknown>) {
  return { prisma } as never;
}

function makePrisma() {
  return {
    communityMember: {
      findFirst: jest.fn<any>(),
      create: jest.fn<any>(),
      update: jest.fn<any>(),
    },
    communityJoinRequest: {
      updateMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
    },
  };
}

const admission = {
  communityId: COMMUNITY_ID,
  userId: USER_ID,
  via: 'self' as const,
  joinCountry: null,
  createdBy: CREATOR_ID,
};

afterEach(() => {
  (scheduleCommunityMemberBroadcastFrom as jest.Mock).mockClear();
});

describe('admitCommunityMember — course sur l’index unique (#16696)', () => {
  it('create en P2002, ligne ACTIVE relue : admitted: false, aucune seconde écriture ni annonce', async () => {
    const prisma = makePrisma();
    const activeWinner = winner();
    prisma.communityMember.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(activeWinner);
    prisma.communityMember.create.mockRejectedValueOnce(p2002());
    prisma.communityMember.update.mockResolvedValue(winner());
    const engagement = { recordActivity: jest.fn<any>().mockResolvedValue(undefined) };

    const result = await admitCommunityMember(makeFastify(prisma), engagement, admission);

    expect(result.admitted).toBe(false);
    expect(result.member).toBe(activeWinner);
    expect(result.member.role).toBe('admin');
    expect(prisma.communityMember.create).toHaveBeenCalledTimes(1);
    expect(prisma.communityMember.update).not.toHaveBeenCalled();
    expect(prisma.communityMember.findFirst).toHaveBeenCalledTimes(2);
    expect(scheduleCommunityMemberBroadcastFrom).not.toHaveBeenCalled();
    expect(engagement.recordActivity).not.toHaveBeenCalled();
    expect(prisma.communityJoinRequest.updateMany).not.toHaveBeenCalled();
  });

  it('create en P2002, ligne INACTIVE relue : réactivation par son id, en MEMBER', async () => {
    const prisma = makePrisma();
    const inactive = winner({ id: 'cm-old', isActive: false, role: 'admin', leftAt: new Date('2026-03-01T00:00:00Z') });
    const reactivated = winner({ id: 'cm-old', isActive: true, role: 'member', leftAt: null });
    prisma.communityMember.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(inactive);
    prisma.communityMember.create.mockRejectedValueOnce(p2002());
    prisma.communityMember.update.mockResolvedValue(reactivated);
    const engagement = { recordActivity: jest.fn<any>().mockResolvedValue(undefined) };

    const result = await admitCommunityMember(makeFastify(prisma), engagement, admission);

    expect(result.admitted).toBe(true);
    expect(result.member).toBe(reactivated);
    expect(prisma.communityMember.update).toHaveBeenCalledTimes(1);
    expect(prisma.communityMember.update).toHaveBeenCalledWith({
      where: { id: 'cm-old', ...departedMembers },
      data: expect.objectContaining({ isActive: true, leftAt: null, role: 'member', joinedVia: 'self', joinCountry: null, joinedAt: expect.any(Date) }),
      include: expect.anything(),
    });
    expect(scheduleCommunityMemberBroadcastFrom).toHaveBeenCalledTimes(1);
    expect(scheduleCommunityMemberBroadcastFrom).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ kind: 'joined', communityId: COMMUNITY_ID, userId: USER_ID, role: 'member', via: 'self' }),
    );
  });

  it('une erreur autre que l’unicité remonte inchangée, sans relecture', async () => {
    const prisma = makePrisma();
    const failure = Object.assign(new Error('database down'), { code: 'P1001' });
    prisma.communityMember.findFirst.mockResolvedValueOnce(null);
    prisma.communityMember.create.mockRejectedValueOnce(failure);
    const engagement = { recordActivity: jest.fn<any>().mockResolvedValue(undefined) };

    await expect(admitCommunityMember(makeFastify(prisma), engagement, admission)).rejects.toBe(failure);

    expect(prisma.communityMember.findFirst).toHaveBeenCalledTimes(1);
    expect(prisma.communityMember.update).not.toHaveBeenCalled();
    expect(scheduleCommunityMemberBroadcastFrom).not.toHaveBeenCalled();
  });
});
