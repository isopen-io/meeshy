/**
 * #14272 — `announceWithdrawals` retire les notifications des partants
 * quand l'administration resserre une audience vers FRIENDS/COMMUNITY,
 * sans dépendre du drapeau `withdrawing` (faux pour un set-visibility
 * non-PRIVATE, `post-gestures.ts:109-110`). PRIVATE garde le retrait
 * total ; une remise en ligne ne retire rien.
 *
 * @jest-environment node
 */
import { describe, it, expect, beforeEach, jest } from '@jest/globals';

jest.mock('../../../services/posts/retractPostNotifications', () => ({
  retractPostNotifications: jest.fn(async () => 0),
}));
jest.mock('../../../services/posts/retractLostAudienceNotifications', () => ({
  retractLostAudienceNotifications: jest.fn(async () => 0),
}), { virtual: true });
jest.mock('../../../services/notifications/notification-service-registry', () => ({
  getSharedNotificationService: () => ({}),
}));
jest.mock('../../../socketio/broadcastPostRemoval', () => ({ broadcastPostRemoval: jest.fn() }));
jest.mock('../../../socketio/postRoomAccess', () => ({
  evictPostRoomReadersWithoutAccess: jest.fn(async () => undefined),
}));
jest.mock('../../../socketio/announceCitedPostWithdrawal', () => ({
  announceCitedPostWithdrawal: jest.fn(async () => undefined),
}));
jest.mock('../../../utils/logger', () => ({ logWarn: jest.fn(), logError: jest.fn() }));

import { announceWithdrawals, type ModerationPlan } from '../publication-moderation-writer';
import { retractPostNotifications } from '../../../services/posts/retractPostNotifications';
import { retractLostAudienceNotifications } from '../../../services/posts/retractLostAudienceNotifications';

const total = retractPostNotifications as unknown as jest.Mock;
const perRecipient = retractLostAudienceNotifications as unknown as jest.Mock;

const POST_ID = '507f1f77bcf86cd799439011';
const AUTHOR_ID = '507f1f77bcf86cd799439031';

const prisma = { marker: 'prisma' } as unknown;

const state = (visibility: string, over: Record<string, unknown> = {}) => ({
  visibility,
  moderationHiddenAt: null,
  moderationHiddenById: null,
  moderationPriorVisibility: null,
  ...over,
});

const plan = (before: ReturnType<typeof state>, after: ReturnType<typeof state>): ModerationPlan =>
  ({
    row: {
      id: POST_ID,
      authorId: AUTHOR_ID,
      type: 'POST',
      visibility: before.visibility,
      visibilityUserIds: [],
      moderationHiddenAt: before.moderationHiddenAt,
      moderationHiddenById: before.moderationHiddenById,
      moderationPriorVisibility: before.moderationPriorVisibility,
      repostOfId: null,
      originalRepostOfId: null,
    },
    before,
    after,
  }) as unknown as ModerationPlan;

const fastify = () =>
  ({ prisma, log: {}, socialEvents: {}, socketIOHandler: undefined }) as never;

beforeEach(() => {
  jest.clearAllMocks();
});

describe('announceWithdrawals — retrait par destinataire (#14272)', () => {
  it('PUBLIC → FRIENDS, withdrawing=false : retrait par destinataire, pas de retrait total', () => {
    announceWithdrawals(fastify(), false, [plan(state('PUBLIC'), state('FRIENDS'))]);

    expect(perRecipient).toHaveBeenCalledTimes(1);
    expect(perRecipient.mock.calls[0]?.[0]).toBe(prisma);
    expect(perRecipient.mock.calls[0]?.[1]).toBe(POST_ID);
    expect(total).not.toHaveBeenCalled();
  });

  it('FRIENDS → COMMUNITY (audiences incomparables) : retrait par destinataire', () => {
    announceWithdrawals(fastify(), false, [plan(state('FRIENDS'), state('COMMUNITY'))]);

    expect(perRecipient).toHaveBeenCalledTimes(1);
    expect(perRecipient.mock.calls[0]?.[1]).toBe(POST_ID);
    expect(total).not.toHaveBeenCalled();
  });

  it('remise en ligne PRIVATE → PUBLIC : aucun retrait', () => {
    const before = state('PRIVATE', {
      moderationHiddenAt: new Date('2026-12-01T00:00:00Z'),
      moderationHiddenById: 'admin-1',
      moderationPriorVisibility: 'PUBLIC',
    });
    announceWithdrawals(fastify(), false, [plan(before, state('PUBLIC'))]);

    expect(perRecipient).not.toHaveBeenCalled();
    expect(total).not.toHaveBeenCalled();
  });

  it('même visibility : aucun retrait', () => {
    announceWithdrawals(fastify(), false, [plan(state('FRIENDS'), state('FRIENDS'))]);

    expect(perRecipient).not.toHaveBeenCalled();
    expect(total).not.toHaveBeenCalled();
  });

  it('PUBLIC → PRIVATE, withdrawing=true : retrait total inchangé, pas de retrait par destinataire', () => {
    announceWithdrawals(fastify(), true, [plan(state('PUBLIC'), state('PRIVATE'))]);

    expect(total).toHaveBeenCalledTimes(1);
    expect(total.mock.calls[0]?.[0]).toBe(prisma);
    expect(total.mock.calls[0]?.[1]).toEqual([POST_ID]);
    expect(perRecipient).not.toHaveBeenCalled();
  });
});
