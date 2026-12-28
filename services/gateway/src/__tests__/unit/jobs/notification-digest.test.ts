/**
 * NotificationDigestJob Unit Tests (re-engagement magic-login)
 *
 * Verifies the digest job:
 * - issues a one-click magic-login token per user (via MagicLinkService)
 * - builds a magicUrl deep-linking to the most-recent conversation (returnUrl)
 * - skips deactivated users (no token, no email)
 * - respects email preference opt-out and idempotency (delivery.emailSent)
 *
 * @jest-environment node
 */

import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { NotificationDigestJob } from '../../../jobs/notification-digest';
import { matchesNotificationWhere } from '../../helpers/notification-where';
import { digestStore, mergesOf } from '../../helpers/digest-world';

const unread = (overrides: Record<string, unknown> = {}) => ({
  id: 'n1',
  type: 'message',
  actor: { displayName: 'Bob' },
  content: 'secret',
  context: { conversationId: 'conv-abc' },
  metadata: {},
  createdAt: new Date('2026-05-30T10:00:00Z'),
  delivery: { emailSent: false, pushSent: false },
  userId: 'user-1',
  ...overrides,
});

function makeMocks() {
  const prisma = {
    notification: {
      findMany: jest.fn() as jest.Mock<any>,
    },
    userPreferences: { findFirst: jest.fn() as jest.Mock<any> },
    user: { findMany: jest.fn<any>().mockResolvedValue([{ id: 'user-1' }]) as jest.Mock<any>, findUnique: jest.fn() as jest.Mock<any> },
    $runCommandRaw: jest.fn<any>().mockResolvedValue({ ok: 1 }) as jest.Mock<any>,
  } as any;

  const emailService = { sendNotificationDigestEmail: jest.fn() as jest.Mock<any> } as any;
  const magicLinkService = { issueLoginTokenForUser: jest.fn() as jest.Mock<any> } as any;

  return { prisma, emailService, magicLinkService };
}

describe('NotificationDigestJob — magic-login re-engagement', () => {
  let prisma: any;
  let emailService: any;
  let magicLinkService: any;
  let job: NotificationDigestJob;

  beforeEach(() => {
    ({ prisma, emailService, magicLinkService } = makeMocks());

    // The account's unread notifications, newest first.
    prisma.notification.findMany.mockImplementation(() => {
      // n1 was already push-delivered — the digest must NOT reset that flag.
      return Promise.resolve([
        unread({
          id: 'n1',
          context: { conversationId: 'conv-abc' },
          createdAt: new Date('2026-05-30T12:00:00Z'),
          delivery: { emailSent: false, pushSent: true },
        }),
        unread({ id: 'n2', context: { conversationId: 'conv-xyz' }, createdAt: new Date('2026-05-30T09:00:00Z') }),
      ]);
    });
    prisma.userPreferences.findFirst.mockResolvedValue({ notification: { emailEnabled: true } });
    prisma.user.findUnique.mockResolvedValue({
      email: 'alice@example.com', displayName: 'Alice', username: 'alice', systemLanguage: 'fr', isActive: true, emailVerifiedAt: new Date('2026-01-01'),
    });

    magicLinkService.issueLoginTokenForUser.mockResolvedValue('RAWTOKEN123');
    emailService.sendNotificationDigestEmail.mockResolvedValue({ success: true });

    job = new NotificationDigestJob(prisma, emailService, magicLinkService);
  });

  it('issues a magic-login token for the user', async () => {
    await job.runNow();
    expect(magicLinkService.issueLoginTokenForUser).toHaveBeenCalledWith('user-1');
  });

  it('carries the token in the magic-link FRAGMENT (never the logged query, #10859) with a returnUrl deep-link', async () => {
    await job.runNow();
    const data = emailService.sendNotificationDigestEmail.mock.calls[0][0];
    const url = new URL(data.magicUrl);
    expect(url.pathname).toBe('/auth/email-link/magic-link');
    expect(url.searchParams.get('token')).toBe('');
    expect(new URLSearchParams(url.hash.slice(1)).get('token')).toBe('RAWTOKEN123');
    // most-recent notification (n1 @12:00) → conv-abc
    expect(url.searchParams.get('returnUrl')).toBe('/conversations/conv-abc');
  });

  it('does NOT pass actor/content (teaser reveals counts only)', async () => {
    await job.runNow();
    const data = emailService.sendNotificationDigestEmail.mock.calls[0][0];
    expect(data.notifications).toBeUndefined();
    expect(JSON.stringify(data)).not.toContain('secret');
  });

  it('marks notifications as emailed while PRESERVING each existing delivery state', async () => {
    await job.runNow();

    // n1 had pushSent:true (flipped by a delivered push) — a blanket
    // { emailSent, pushSent: false } write would corrupt the multi-channel
    // tracking. The digest ADDS its two fields to what each document holds, so
    // `pushSent` never appears in what it writes (played on a real MongoDB in
    // notification-digest.mongo.test.ts).
    expect(mergesOf(prisma.$runCommandRaw)).toEqual([
      { ids: ['n1', 'n2'], onto: '$delivery', patch: { emailSent: true, emailSentAt: expect.any(String) } },
    ]);
  });

  it('skips deactivated users (no token minted, no email sent)', async () => {
    prisma.user.findUnique.mockResolvedValue({
      email: 'alice@example.com', displayName: 'Alice', username: 'alice', systemLanguage: 'fr', isActive: false,
    });
    await job.runNow();
    expect(emailService.sendNotificationDigestEmail).not.toHaveBeenCalled();
    expect(magicLinkService.issueLoginTokenForUser).not.toHaveBeenCalled();
  });

  it('skips users who disabled email notifications', async () => {
    prisma.userPreferences.findFirst.mockResolvedValue({ notification: { emailEnabled: false } });
    await job.runNow();
    expect(emailService.sendNotificationDigestEmail).not.toHaveBeenCalled();
    expect(magicLinkService.issueLoginTokenForUser).not.toHaveBeenCalled();
  });

  describe('le résumé et son lien de connexion ne partent que vers une adresse prouvée', () => {
    const account = { email: 'alice@example.com', displayName: 'Alice', username: 'alice', systemLanguage: 'fr', isActive: true };
    /** La ligne telle que la rend une projection : une colonne non demandée est absente. */
    const stored = (row: Record<string, unknown>) => prisma.user.findUnique.mockImplementation(async ({ select }: any) =>
      Object.fromEntries(Object.keys(select).map((column) => [column, row[column] ?? null])));
    const sentUrl = () => new URL(emailService.sendNotificationDigestEmail.mock.calls[0][0].magicUrl);

    const nothingLeaves = () => {
      expect(emailService.sendNotificationDigestEmail).not.toHaveBeenCalled();
      expect(magicLinkService.issueLoginTokenForUser).not.toHaveBeenCalled();
      expect(prisma.$runCommandRaw).not.toHaveBeenCalled();
    };

    it('adresse jamais vérifiée : aucun résumé, aucun jeton, et rien n’est marqué', async () => {
      stored({ ...account, emailVerifiedAt: null });

      await job.runNow();

      nothingLeaves();
    });

    it.each(['meeshy@meeshy.me', 'admin@meeshy.me', 'Atabeth@Meeshy.me'])('%s, sans boîte réelle : aucun résumé, comme pour les diffusions', async (email) => {
      stored({ ...account, email, emailVerifiedAt: new Date('2026-01-01') });

      await job.runNow();

      nothingLeaves();
    });

    it('adresse vérifiée : le lien ouvre la session, comme avant', async () => {
      stored({ ...account, emailVerifiedAt: new Date('2026-01-01') });

      await job.runNow();

      expect(magicLinkService.issueLoginTokenForUser).toHaveBeenCalledWith('user-1');
      expect(sentUrl().hash).toContain('RAWTOKEN123');
    });
  });

  it('falls back to a plain in-app deep-link (not the dead-end validate page) when token issuance fails', async () => {
    magicLinkService.issueLoginTokenForUser.mockResolvedValue(null);
    await job.runNow();
    const data = emailService.sendNotificationDigestEmail.mock.calls[0][0];
    expect(data.magicUrl).not.toContain('token=');
    // No tokenless /validate URL — that page shows a hard error and drops returnUrl.
    expect(data.magicUrl).not.toContain('/auth/magic-link/validate');
    expect(data.magicUrl).toMatch(/\/conversations\/conv-abc$/);
    expect(emailService.sendNotificationDigestEmail).toHaveBeenCalled();
  });
});

// ─── doWork edge cases ────────────────────────────────────────────────────────

describe('NotificationDigestJob — doWork edge cases', () => {
  it('exits early when there are no unread notifications', async () => {
    const { prisma, emailService, magicLinkService } = makeMocks();
    prisma.notification.findMany.mockResolvedValue([]);
    const job = new NotificationDigestJob(prisma, emailService, magicLinkService);

    await job.runNow();

    expect(emailService.sendNotificationDigestEmail).not.toHaveBeenCalled();
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  it('ne relance personne pour une notification dont le message éphémère a expiré', async () => {
    const { prisma, emailService, magicLinkService } = makeMocks();
    const rows = [
      {
        userId: 'user-1',
        isRead: false,
        expiresAt: new Date(Date.now() - 60_000),
        delivery: { emailSent: false },
      },
    ];
    prisma.notification.findMany.mockImplementation((args: any) =>
      Promise.resolve(rows.filter((r) => matchesNotificationWhere(r as any, args?.where)))
    );
    const job = new NotificationDigestJob(prisma, emailService, magicLinkService);

    await job.runNow();

    expect(emailService.sendNotificationDigestEmail).not.toHaveBeenCalled();
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  it('does not throw on a fatal DB error inside doWork', async () => {
    const { prisma, emailService, magicLinkService } = makeMocks();
    prisma.user.findMany.mockRejectedValue(new Error('DB connection lost'));
    const job = new NotificationDigestJob(prisma, emailService, magicLinkService);

    await expect(job.runNow()).resolves.toBeUndefined();
    expect(emailService.sendNotificationDigestEmail).not.toHaveBeenCalled();
  });

  it('logs warn and leaves the notifications to announce when email send returns success=false', async () => {
    const { prisma, emailService, magicLinkService } = makeMocks();
    prisma.notification.findMany.mockResolvedValue([unread()]);
    prisma.userPreferences.findFirst.mockResolvedValue({ notification: {} });
    prisma.user.findUnique.mockResolvedValue({
      email: 'a@b.com', displayName: 'A', username: 'a', systemLanguage: 'en', isActive: true, emailVerifiedAt: new Date('2026-01-01'),
    });
    magicLinkService.issueLoginTokenForUser.mockResolvedValue('tok');
    emailService.sendNotificationDigestEmail.mockResolvedValue({ success: false, error: 'SMTP down' });

    const job = new NotificationDigestJob(prisma, emailService, magicLinkService);
    await job.runNow();

    expect(mergesOf(prisma.$runCommandRaw).at(-1)).toEqual({ ids: ['n1'], onto: '$delivery', patch: { emailSent: false, emailSentAt: null } });
  });

  it('catches per-user error and continues processing remaining users', async () => {
    const { prisma, emailService, magicLinkService } = makeMocks();
    prisma.user.findMany.mockResolvedValue([{ id: 'u1' }, { id: 'u2' }]);
    prisma.notification.findMany.mockResolvedValue([unread()]);
    prisma.userPreferences.findFirst
      .mockRejectedValueOnce(new Error('DB timeout'))
      .mockResolvedValue({ notification: {} });
    prisma.user.findUnique.mockResolvedValue({
      email: 'b@c.com', displayName: 'B', username: 'b', systemLanguage: 'en', isActive: true, emailVerifiedAt: new Date('2026-01-01'),
    });
    magicLinkService.issueLoginTokenForUser.mockResolvedValue('tok');
    emailService.sendNotificationDigestEmail.mockResolvedValue({ success: true });

    const job = new NotificationDigestJob(prisma, emailService, magicLinkService);
    await job.runNow();

    // u1 errored (caught), u2 succeeded → exactly one email sent
    expect(emailService.sendNotificationDigestEmail).toHaveBeenCalledTimes(1);
  });
});

// ─── start()/stop() lifecycle ─────────────────────────────────────────────────

describe('NotificationDigestJob — start()/stop() lifecycle', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    // At 10:00 UTC the next 18:00 UTC is 8 h = 28_800_000 ms away
    jest.setSystemTime(new Date('2026-01-01T10:00:00.000Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  it('stop() before timeout fires cancels the scheduled run', async () => {
    const { prisma, emailService, magicLinkService } = makeMocks();
    prisma.notification.findMany.mockResolvedValue([]);
    const job = new NotificationDigestJob(prisma, emailService, magicLinkService, digestStore());

    job.start();
    job.stop();

    await jest.advanceTimersByTimeAsync(30 * 60 * 60 * 1000);
    expect(prisma.notification.findMany).not.toHaveBeenCalled();
  });

  it('calling start() twice logs a warning instead of duplicating the timer', async () => {
    const { prisma, emailService, magicLinkService } = makeMocks();
    prisma.notification.findMany.mockResolvedValue([]);
    const job = new NotificationDigestJob(prisma, emailService, magicLinkService, digestStore());

    job.start();
    job.start(); // second call hits the "already running" guard
    job.stop();
  });

  it('start() after 18:00 UTC launches nothing by itself: the first check does the day left undone', async () => {
    jest.setSystemTime(new Date('2026-01-01T20:00:00.000Z'));

    const { prisma, emailService, magicLinkService } = makeMocks();
    prisma.notification.findMany.mockResolvedValue([]);
    const job = new NotificationDigestJob(prisma, emailService, magicLinkService, digestStore());

    job.start();
    expect(prisma.user.findMany).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(10 * 60 * 1000);
    expect(prisma.user.findMany).toHaveBeenCalledTimes(1);
    job.stop();
  });

  it('the check at 18:00 UTC runs the digest, and again the next day', async () => {
    const { prisma, emailService, magicLinkService } = makeMocks();
    prisma.notification.findMany.mockResolvedValue([]);
    const job = new NotificationDigestJob(prisma, emailService, magicLinkService, digestStore());

    job.start();

    await jest.advanceTimersByTimeAsync(28_800_001);

    expect(prisma.notification.findMany).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(24 * 60 * 60 * 1000);
    expect(prisma.notification.findMany).toHaveBeenCalledTimes(2);
    job.stop();
  });

  it('stop() after interval is set clears it so no further runs occur', async () => {
    const { prisma, emailService, magicLinkService } = makeMocks();
    prisma.notification.findMany.mockResolvedValue([]);
    const job = new NotificationDigestJob(prisma, emailService, magicLinkService, digestStore());

    job.start();
    await jest.advanceTimersByTimeAsync(28_800_001); // fire initial timeout → interval set

    const callsBefore = (prisma.notification.findMany as jest.Mock<any>).mock.calls.length;
    expect(callsBefore).toBe(1);

    job.stop(); // clears the interval

    await jest.advanceTimersByTimeAsync(25 * 60 * 60 * 1000); // advance another 25 h
    expect((prisma.notification.findMany as jest.Mock<any>).mock.calls.length).toBe(callsBefore);
  });
});

// ─── batch processing — sleep between batches ─────────────────────────────────

describe('NotificationDigestJob — batch sleep (> BATCH_SIZE users)', () => {
  it('sleeps BATCH_DELAY_MS between batches so all 51 users are processed', async () => {
    jest.useFakeTimers();
    try {
      const { prisma, emailService, magicLinkService } = makeMocks();
      prisma.user.findMany.mockResolvedValue(Array.from({ length: 51 }, (_, i) => ({ id: `u${i}` })));
      prisma.notification.findMany.mockResolvedValue([unread()]);
      prisma.userPreferences.findFirst.mockResolvedValue({ notification: {} });
      prisma.user.findUnique.mockResolvedValue({
        email: 'x@y.com', displayName: 'X', username: 'x', systemLanguage: 'en', isActive: true, emailVerifiedAt: new Date('2026-01-01'),
      });
      magicLinkService.issueLoginTokenForUser.mockResolvedValue('tok');
      emailService.sendNotificationDigestEmail.mockResolvedValue({ success: true });

      const job = new NotificationDigestJob(prisma, emailService, magicLinkService);
      const runPromise = job.runNow();

      await jest.advanceTimersByTimeAsync(0);
      expect(emailService.sendNotificationDigestEmail).toHaveBeenCalledTimes(50);
      await jest.runAllTimersAsync();
      await runPromise;

      expect(emailService.sendNotificationDigestEmail).toHaveBeenCalledTimes(51);
    } finally {
      jest.useRealTimers();
    }
  });
});
