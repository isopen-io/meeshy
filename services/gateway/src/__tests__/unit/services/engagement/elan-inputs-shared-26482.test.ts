/**
 * Un compte, une lecture de ses entrées d'élan par minute, quel que soit le
 * nombre de modules qui créditent (#26482) — et le partage ne coûte aucun point :
 * une famille tout juste active et une coordonnée tout juste prouvée comptent
 * pour le module suivant comme s'il relisait la base.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { DEFAULT_ENGAGEMENT_SCALE } from '@meeshy/shared/types/engagement-scale';
import { EngagementService } from '../../../../services/engagement/EngagementService';
import { routeCounterWrites, type CounterWrite } from '../../../../services/engagement/__tests__/mongoLikeCounters';
import { getSharedNotificationService } from '../../../../services/notifications/notification-service-registry';

jest.mock('../../../../services/notifications/notification-service-registry');
jest.mock('../../../../services/notifications/NotificationService');

const priceOf = (key: keyof typeof DEFAULT_ENGAGEMENT_SCALE.operations): number => DEFAULT_ENGAGEMENT_SCALE.operations[key].points;

/** Une base minimale qui se souvient des axes crédités et de la preuve de contact. */
function makeAccount() {
  const credited: Array<{ axisKey: string; points: number }> = [];
  const contact: { emailVerifiedAt: Date | null } = { emailVerifiedAt: null };
  const counterWrite = jest.fn(async (write: CounterWrite) => {
    credited.push({ axisKey: write.axisKey, points: write.points });
    return { count: 2 };
  });
  const findCounters = jest.fn(async (_args: unknown) => credited.map(({ axisKey }) => ({ axisKey })));
  const prisma = {
    engagementCounter: { findMany: findCounters },
    engagementMilestone: { create: jest.fn(async () => ({})), findMany: jest.fn(async () => []) },
    engagementConversationCredit: { create: jest.fn(async () => ({})) },
    engagementScaleConfig: { findUnique: jest.fn(async () => null) },
    engagementQuota: { upsert: jest.fn(async () => ({ count: 1 })), update: jest.fn(async () => ({ count: 1 })), updateMany: jest.fn(async () => ({ count: 0 })), create: jest.fn(async () => ({})), findUnique: jest.fn(async () => null) },
    conversationEngagement: { findUnique: jest.fn(async () => null), upsert: jest.fn(async () => ({})) },
    user: { findUnique: jest.fn(async () => ({ ...contact })), update: jest.fn(async () => ({})), updateMany: jest.fn(async () => ({ count: 1 })) },
    $transaction: jest.fn(async (run: (tx: unknown) => Promise<unknown>) => run(prisma)),
    $runCommandRaw: routeCounterWrites(counterWrite as never, jest.fn(async () => ({ ok: 1, value: { engagementScore: 0 } })) as never),
  } as unknown as PrismaClient;
  /** Un module de plus : chacun construit son propre moteur. */
  const module = () => new EngagementService(prisma);
  const elanReads = () => findCounters.mock.calls.filter(([args]) => JSON.stringify(args).includes('updatedAt')).length;
  return { module, contact, credited, elanReads };
}

describe('l’élan se lit une fois par compte et par minute, tous modules confondus', () => {
  beforeEach(() => {
    jest.mocked(getSharedNotificationService).mockReturnValue(undefined as never);
  });

  it('trois modules qui créditent le même compte ne lisent qu’une fois ses entrées', async () => {
    const account = makeAccount();

    await account.module().recordActivity('u-1', 'content.text_message');
    await account.module().recordActivity('u-1', 'comment.text');
    await account.module().recordActivity('u-1', 'tool.sticker');

    expect(account.elanReads()).toBe(1);
  });

  it('la famille qu’un module vient de créditer multiplie le geste du module suivant', async () => {
    const account = makeAccount();

    await account.module().recordActivity('u-1', 'content.text_message');
    await account.module().recordActivity('u-1', 'comment.text');

    expect(account.credited.at(-1)).toEqual({ axisKey: 'comment.text', points: priceOf('comment.text') * 2 });
  });

  it('la famille d’un crédit du jeu compte pour le geste suivant', async () => {
    const account = makeAccount();
    await account.module().recordActivity('u-1', 'comment.text');

    await account.module().creditGamePoints('u-1', 5, 'content.text_message');
    await account.module().recordActivity('u-1', 'comment.text');

    expect(account.credited.at(-1)).toEqual({ axisKey: 'comment.text', points: priceOf('comment.text') * 2 });
  });

  it('une adresse prouvée ouvre le plein prix au module suivant, sans attendre une minute', async () => {
    const account = makeAccount();
    await account.module().recordActivity('u-1', 'comment.text');

    account.contact.emailVerifiedAt = new Date();
    await account.module().recordActivity('u-1', 'profile.email_verified');
    await account.module().recordActivity('u-1', 'content.post');

    expect(account.credited.at(-1)?.points).toBeGreaterThanOrEqual(priceOf('content.post'));
  });
});
